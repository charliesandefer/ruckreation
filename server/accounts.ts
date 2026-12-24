import { createHash, randomBytes, randomInt } from 'node:crypto';
import { unlink } from 'node:fs/promises';
import { join } from 'node:path';
import type { DB } from './db.ts';
import { transaction } from './db.ts';
import type { Mailer } from './mailer.ts';
import { hashPassword, verifyPassword } from './passwords.ts';
import { getAvatarPath } from './profiles.ts';

export class AuthError extends Error {
  status: number;
  fields: Record<string, string>;
  constructor(message: string, status = 400, fields: Record<string, string> = {}) {
    super(message);
    this.status = status;
    this.fields = fields;
  }
}

const HOUR_MS = 3_600_000;
export const RESET_TTL_MS = HOUR_MS;
/** Requests beyond this many live links per account in an hour are ignored (stops email spam to someone). */
export const MAX_RESETS_PER_HOUR = 3;

const digest = (token: string) => createHash('sha256').update(token).digest('hex');

export interface ResetOptions {
  mailer: Mailer | null;
  /** Public address of the app, from config. Never taken from the request, so a forged Host header can't redirect the link. */
  appUrl: string | null;
  now: Date;
}

/**
 * Start a password reset. Looks the same to the caller whether or not the email has an account
 * (and whether or not a link was actually sent), so it can't be used to find out who is registered.
 */
export function requestPasswordReset(db: DB, email: string, opts: ResetOptions): Promise<void> | null {
  const user = db.prepare('SELECT id, email FROM users WHERE email = ?').get(email) as { id: number; email: string } | undefined;
  if (!user) return null;

  const sinceIso = new Date(opts.now.getTime() - HOUR_MS).toISOString();
  const recent = (db.prepare('SELECT COUNT(*) AS n FROM password_resets WHERE user_id = ? AND created_at >= ?').get(user.id, sinceIso) as { n: number }).n;
  if (recent >= MAX_RESETS_PER_HOUR) return null;

  if (!opts.mailer || !opts.appUrl) {
    console.error('[auth] A password reset was requested, but email is not configured (set SMTP_URL, MAIL_FROM and APP_URL). No link was created.');
    return null;
  }

  const token = randomBytes(32).toString('base64url');
  transaction(db, () => {
    // A new link replaces any earlier unused ones (kept, marked used, so they still count toward the hourly limit).
    db.prepare('UPDATE password_resets SET used_at = ? WHERE user_id = ? AND used_at IS NULL').run(opts.now.toISOString(), user.id);
    db.prepare('INSERT INTO password_resets (token_hash, user_id, created_at, expires_at) VALUES (?, ?, ?, ?)').run(
      digest(token),
      user.id,
      opts.now.toISOString(),
      new Date(opts.now.getTime() + RESET_TTL_MS).toISOString(),
    );
  });
  const link = `${opts.appUrl.replace(/\/+$/, '')}/reset-password?token=${token}`;
  return opts.mailer.send({
    to: user.email,
    subject: 'Reset your Ruckreation password',
    text:
      `Someone asked to reset the password for your Ruckreation account.\n\n` +
      `To choose a new password, open this link within 1 hour:\n${link}\n\n` +
      `If that wasn't you, ignore this email. Your password won't change.`,
  });
}

export const VERIFY_TTL_MS = 24 * HOUR_MS;
export const MAX_VERIFICATIONS_PER_HOUR = 5;

/** Email a verification link for the account's current address. Null if nothing was sent. */
export function sendVerification(db: DB, userId: number, opts: ResetOptions): Promise<void> | null {
  const user = db.prepare('SELECT email, email_verified_at FROM users WHERE id = ?').get(userId) as
    | { email: string; email_verified_at: string | null }
    | undefined;
  if (!user || user.email_verified_at || !opts.mailer || !opts.appUrl) return null;
  const sinceIso = new Date(opts.now.getTime() - HOUR_MS).toISOString();
  const recent = (db.prepare('SELECT COUNT(*) AS n FROM email_verifications WHERE user_id = ? AND created_at >= ?').get(userId, sinceIso) as { n: number }).n;
  if (recent >= MAX_VERIFICATIONS_PER_HOUR) return null;

  const token = randomBytes(32).toString('base64url');
  transaction(db, () => {
    db.prepare('UPDATE email_verifications SET used_at = ? WHERE user_id = ? AND used_at IS NULL').run(opts.now.toISOString(), userId);
    db.prepare('INSERT INTO email_verifications (token_hash, user_id, email, created_at, expires_at) VALUES (?, ?, ?, ?, ?)').run(
      digest(token),
      userId,
      user.email,
      opts.now.toISOString(),
      new Date(opts.now.getTime() + VERIFY_TTL_MS).toISOString(),
    );
  });
  const link = `${opts.appUrl.replace(/\/+$/, '')}/verify-email?token=${token}`;
  return opts.mailer.send({
    to: user.email,
    subject: 'Confirm your email for Ruckreation',
    text: `Welcome to Ruckreation! Confirm this is your email address by opening this link within 24 hours:\n${link}\n\nIf you didn't create an account, ignore this email and nothing will happen.`,
  });
}

/** Mark the address as verified. The link works once, and only while the account still has that address. */
export function verifyEmail(db: DB, token: string, now: Date): number {
  const row = db
    .prepare('SELECT user_id, email, expires_at, used_at FROM email_verifications WHERE token_hash = ?')
    .get(digest(token)) as { user_id: number; email: string; expires_at: string; used_at: string | null } | undefined;
  const bad = () => new AuthError('This confirmation link is invalid or has expired. Request a new one.', 400);
  if (!row || row.used_at || row.expires_at <= now.toISOString()) throw bad();
  const ok = transaction(db, () => {
    const claimed = db.prepare('UPDATE email_verifications SET used_at = ? WHERE token_hash = ? AND used_at IS NULL').run(now.toISOString(), digest(token));
    if (claimed.changes !== 1) return false;
    const res = db
      .prepare('UPDATE users SET email_verified_at = COALESCE(email_verified_at, ?) WHERE id = ? AND email = ?')
      .run(now.toISOString(), row.user_id, row.email);
    return res.changes === 1;
  });
  if (!ok) throw bad();
  return row.user_id;
}

/** Set a new password from a reset link, once. Signs the account out everywhere. */
export async function resetPassword(db: DB, token: string, newPassword: string, opts: { mailer: Mailer | null; now: Date }) {
  const invalid = () => new AuthError('This reset link is invalid or has expired. Request a new one.', 400);
  const row = db
    .prepare('SELECT user_id, expires_at, used_at FROM password_resets WHERE token_hash = ?')
    .get(digest(token)) as { user_id: number; expires_at: string; used_at: string | null } | undefined;
  if (!row || row.used_at || row.expires_at <= opts.now.toISOString()) throw invalid();

  const hash = await hashPassword(newPassword);
  const claimed = transaction(db, () => {
    // The WHERE clause makes the link single-use even if two requests race.
    const res = db.prepare('UPDATE password_resets SET used_at = ? WHERE token_hash = ? AND used_at IS NULL').run(opts.now.toISOString(), digest(token));
    if (res.changes !== 1) return false;
    // Opening the emailed link also proves the person controls the inbox.
    db.prepare('UPDATE users SET password_hash = ?, updated_at = ?, email_verified_at = COALESCE(email_verified_at, ?) WHERE id = ?').run(hash, opts.now.toISOString(), opts.now.toISOString(), row.user_id);
    db.prepare('DELETE FROM sessions WHERE user_id = ?').run(row.user_id);
    db.prepare('DELETE FROM password_resets WHERE user_id = ? AND used_at IS NULL').run(row.user_id);
    return true;
  });
  if (!claimed) throw invalid();

  const user = db.prepare('SELECT email FROM users WHERE id = ?').get(row.user_id) as { email: string } | undefined;
  if (user && opts.mailer) {
    opts.mailer
      .send({
        to: user.email,
        subject: 'Your Ruckreation password was changed',
        text: `The password for your Ruckreation account was just changed, and you were signed out everywhere.\n\nIf that wasn't you, use "Forgot password" right away to secure your account.`,
      })
      .catch((e) => console.error('[auth] could not send the password-changed notice:', (e as Error).message));
  }
}

const TEMP_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // no 0/O or 1/I/L

/**
 * Operator tool for when email isn't set up: give an account a new random password and sign it out
 * everywhere. Returns the password so the operator can pass it to the person; it is not stored.
 * Throws if there is no such account. (A normal reset link is the self-service route.)
 */
export async function operatorResetPassword(db: DB, email: string, now: Date): Promise<string> {
  const user = db.prepare('SELECT id FROM users WHERE email = ? COLLATE NOCASE').get(email.trim()) as { id: number } | undefined;
  if (!user) throw new AuthError(`No account with the email ${email.trim()}`, 404);
  const parts: string[] = [];
  for (let g = 0; g < 3; g++) {
    let s = '';
    for (let i = 0; i < 4; i++) s += TEMP_ALPHABET[randomInt(TEMP_ALPHABET.length)];
    parts.push(s);
  }
  const password = parts.join('-');
  const hash = await hashPassword(password);
  transaction(db, () => {
    db.prepare('UPDATE users SET password_hash = ?, updated_at = ? WHERE id = ?').run(hash, now.toISOString(), user.id);
    db.prepare('DELETE FROM sessions WHERE user_id = ?').run(user.id);
    db.prepare('DELETE FROM password_resets WHERE user_id = ? AND used_at IS NULL').run(user.id);
  });
  return password;
}

/**
 * Permanently delete an account and everything tied to it: profile, picture, preferences,
 * saved and completed activities with their ratings, event attendance and sessions. The user must
 * confirm with their password. Everything cascades from the users row.
 */
export async function deleteAccount(db: DB, userId: number, password: string, uploadDir: string) {
  const user = db.prepare('SELECT password_hash FROM users WHERE id = ?').get(userId) as { password_hash: string } | undefined;
  if (!user) throw new AuthError('No such account', 404);
  if (!(await verifyPassword(password, user.password_hash))) throw new AuthError('That password isn’t right', 403, { password: 'Wrong password' });

  const avatar = getAvatarPath(db, userId);
  db.prepare('DELETE FROM users WHERE id = ?').run(userId);
  if (avatar) await unlink(join(uploadDir, 'avatars', avatar)).catch(() => {});
}
