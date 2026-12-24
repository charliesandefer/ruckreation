import { unlink } from 'node:fs/promises';
import { join } from 'node:path';
import type { DB } from './db.ts';
import { transaction } from './db.ts';
import { getAvatarPath } from './profiles.ts';

export class ModerationError extends Error {
  status: number;
  constructor(message: string, status = 400) {
    super(message);
    this.status = status;
  }
}

/** SQL fragment: true when the user in `column` is not suspended. Used wherever other users' content is shown. */
export const notSuspended = (column: string) => `NOT EXISTS (SELECT 1 FROM users su WHERE su.id = ${column} AND su.suspended_at IS NOT NULL)`;

export const REPORT_REASONS = ['inappropriate-name', 'inappropriate-picture', 'spam', 'harassment', 'other'] as const;
export type ReportReason = (typeof REPORT_REASONS)[number];

const MAX_REPORTS_PER_DAY = 20;

export interface ReportInput {
  userId: number;
  reason: ReportReason;
  /** Set when reporting someone's review on that activity rather than their name or picture. */
  activityId?: number;
  note?: string;
}

/**
 * File a report about another user. Reporting the same thing twice while the first is still open
 * is a no-op. Nothing happens to the reported user until the operator acts.
 */
export function createReport(db: DB, reporterId: number, input: ReportInput, now: Date): { created: boolean } {
  if (input.userId === reporterId) throw new ModerationError('You can’t report yourself');
  const target = db.prepare('SELECT 1 FROM users WHERE id = ?').get(input.userId);
  if (!target) throw new ModerationError('No such user', 404);
  if (input.activityId !== undefined) {
    const review = db
      .prepare('SELECT 1 FROM user_activity_responses WHERE user_id = ? AND activity_id = ? AND completed = 1 AND review_public = 1')
      .get(input.userId, input.activityId);
    if (!review) throw new ModerationError('That review isn’t visible', 404);
  }
  const dup = db
    .prepare("SELECT 1 FROM reports WHERE reporter_id = ? AND target_user_id = ? AND activity_id IS ? AND reason = ? AND status = 'open'")
    .get(reporterId, input.userId, input.activityId ?? null, input.reason);
  if (dup) return { created: false };
  const since = new Date(now.getTime() - 86_400_000).toISOString();
  const recent = (db.prepare('SELECT COUNT(*) AS n FROM reports WHERE reporter_id = ? AND created_at >= ?').get(reporterId, since) as { n: number }).n;
  if (recent >= MAX_REPORTS_PER_DAY) throw new ModerationError('You’ve sent a lot of reports today. Please try again tomorrow.', 429);
  db.prepare('INSERT INTO reports (reporter_id, target_user_id, activity_id, reason, note, created_at) VALUES (?, ?, ?, ?, ?, ?)').run(
    reporterId,
    input.userId,
    input.activityId ?? null,
    input.reason,
    input.note?.trim() || null,
    now.toISOString(),
  );
  return { created: true };
}

// --- Operator actions (used by `npm run moderation`) -----------------------------------------

export interface ReportRow {
  id: number;
  status: string;
  reason: string;
  note: string | null;
  createdAt: string;
  targetId: number;
  targetName: string | null;
  targetEmail: string;
  targetSuspended: boolean;
  activityId: number | null;
  /** The comment on the reported review, if there is one, so you can judge the report. */
  reviewComment: string | null;
  reporterId: number;
  openReportsAboutTarget: number;
}

export function listReports(db: DB, opts: { includeResolved?: boolean } = {}): ReportRow[] {
  const rows = db
    .prepare(
      `SELECT r.id, r.status, r.reason, r.note, r.created_at AS createdAt, r.target_user_id AS targetId, p.display_name AS targetName,
              u.email AS targetEmail, u.suspended_at IS NOT NULL AS targetSuspended, r.activity_id AS activityId, r.reporter_id AS reporterId,
              (SELECT x.comment FROM user_activity_responses x WHERE x.user_id = r.target_user_id AND x.activity_id = r.activity_id) AS reviewComment,
              (SELECT COUNT(*) FROM reports x WHERE x.target_user_id = r.target_user_id AND x.status = 'open') AS openReportsAboutTarget
       FROM reports r JOIN users u ON u.id = r.target_user_id LEFT JOIN profiles p ON p.user_id = r.target_user_id
       ${opts.includeResolved ? '' : "WHERE r.status = 'open'"} ORDER BY r.created_at, r.id`,
    )
    .all() as Record<string, unknown>[];
  return rows.map((r) => ({ ...r, targetSuspended: r.targetSuspended === 1 })) as unknown as ReportRow[];
}

export function resolveReport(db: DB, reportId: number, resolution: string, now: Date) {
  const res = db
    .prepare("UPDATE reports SET status = 'resolved', resolved_at = ?, resolution = ? WHERE id = ? AND status = 'open'")
    .run(now.toISOString(), resolution.trim() || null, reportId);
  if (res.changes !== 1) throw new ModerationError(`No open report #${reportId}`, 404);
}

export async function removePicture(db: DB, userId: number, uploadDir: string) {
  const path = getAvatarPath(db, userId);
  db.prepare('UPDATE profiles SET avatar_path = NULL WHERE user_id = ?').run(userId);
  if (path) await unlink(join(uploadDir, 'avatars', path)).catch(() => {});
  return Boolean(path);
}

export function renameUser(db: DB, userId: number, name: string) {
  const clean = name.trim();
  if (!clean || clean.length > 50) throw new ModerationError('A name is 1 to 50 characters');
  const res = db.prepare('UPDATE profiles SET display_name = ? WHERE user_id = ?').run(clean, userId);
  if (res.changes !== 1) throw new ModerationError(`No user #${userId}`, 404);
}

/** Make someone's review private (their own copy is untouched) without telling them. */
export function hideReview(db: DB, userId: number, activityId: number) {
  const res = db.prepare('UPDATE user_activity_responses SET review_public = 0 WHERE user_id = ? AND activity_id = ?').run(userId, activityId);
  if (res.changes !== 1) throw new ModerationError('No such review', 404);
}

/** Delete the comment on someone's review (the stars stay) without telling them. */
export function removeComment(db: DB, userId: number, activityId: number) {
  const res = db.prepare('UPDATE user_activity_responses SET comment = NULL WHERE user_id = ? AND activity_id = ? AND comment IS NOT NULL').run(userId, activityId);
  if (res.changes !== 1) throw new ModerationError('That review has no comment', 404);
}

/** Signs the person out everywhere, blocks sign-in, and removes them from all public views. Reversible. */
export function suspendUser(db: DB, userId: number, now: Date) {
  transaction(db, () => {
    const res = db.prepare('UPDATE users SET suspended_at = COALESCE(suspended_at, ?) WHERE id = ?').run(now.toISOString(), userId);
    if (res.changes !== 1) throw new ModerationError(`No user #${userId}`, 404);
    db.prepare('DELETE FROM sessions WHERE user_id = ?').run(userId);
  });
}

export function unsuspendUser(db: DB, userId: number) {
  const res = db.prepare('UPDATE users SET suspended_at = NULL WHERE id = ?').run(userId);
  if (res.changes !== 1) throw new ModerationError(`No user #${userId}`, 404);
}
