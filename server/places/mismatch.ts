import type { DB } from '../db.ts';
import { FeedError } from '../feed.ts';
import { notSuspended } from '../moderation.ts';

/**
 * Businesses hidden for an activity template, as template id -> Google place ids.
 * Always includes what `userId` reported themself; includes anything reported by at least
 * `hideAfter` different (non-suspended) people for everyone. Without a user, only the latter.
 */
export function reportedPlaceIds(db: DB, hideAfter: number, userId?: number): Map<string, Set<string>> {
  const out = new Map<string, Set<string>>();
  const add = (rows: { template_id: string; google_place_id: string }[]) => {
    for (const r of rows) {
      const set = out.get(r.template_id) ?? new Set<string>();
      set.add(r.google_place_id);
      out.set(r.template_id, set);
    }
  };
  add(
    db
      .prepare(
        `SELECT template_id, google_place_id FROM place_mismatch_reports r
         WHERE ${notSuspended('r.user_id')}
         GROUP BY template_id, google_place_id HAVING COUNT(*) >= ?`,
      )
      .all(hideAfter) as { template_id: string; google_place_id: string }[],
  );
  if (userId !== undefined) {
    add(
      db.prepare('SELECT template_id, google_place_id FROM place_mismatch_reports WHERE user_id = ?').all(userId) as {
        template_id: string;
        google_place_id: string;
      }[],
    );
  }
  return out;
}

/** Record that a business doesn't fit an activity. Repeating it is harmless. */
export function reportPlaceMismatch(db: DB, userId: number, activityId: number, placeId: number, now: Date) {
  const row = db
    .prepare(
      `SELECT a.template_id, p.google_place_id
       FROM activity_places ap
       JOIN activities a ON a.id = ap.activity_id
       JOIN places p ON p.id = ap.place_id
       WHERE ap.activity_id = ? AND ap.place_id = ?`,
    )
    .get(activityId, placeId) as { template_id: string; google_place_id: string } | undefined;
  if (!row) throw new FeedError('That business isn’t listed for this activity', 404);
  db.prepare(
    `INSERT INTO place_mismatch_reports (user_id, template_id, google_place_id, created_at)
     VALUES (?, ?, ?, ?) ON CONFLICT DO NOTHING`,
  ).run(userId, row.template_id, row.google_place_id, now.toISOString());
}

export interface FlaggedPlace {
  templateId: string;
  activity: string;
  googlePlaceId: string;
  reports: number;
  hidden: boolean;
}

/** For the operator: every flagged business, most-reported first. */
export function listFlaggedPlaces(db: DB, hideAfter: number): FlaggedPlace[] {
  const rows = db
    .prepare(
      `SELECT r.template_id, t.name, r.google_place_id, COUNT(*) AS n
       FROM place_mismatch_reports r JOIN activity_templates t ON t.id = r.template_id
       WHERE ${notSuspended('r.user_id')}
       GROUP BY r.template_id, r.google_place_id ORDER BY n DESC, r.template_id`,
    )
    .all() as { template_id: string; name: string; google_place_id: string; n: number }[];
  return rows.map((r) => ({ templateId: r.template_id, activity: r.name, googlePlaceId: r.google_place_id, reports: r.n, hidden: r.n >= hideAfter }));
}

/** Operator undo: forget every report about one business for one activity. */
export function clearPlaceReports(db: DB, templateId: string, googlePlaceId: string): number {
  return Number(
    db.prepare('DELETE FROM place_mismatch_reports WHERE template_id = ? AND google_place_id = ?').run(templateId, googlePlaceId).changes,
  );
}
