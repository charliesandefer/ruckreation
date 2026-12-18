import { createHash, randomBytes } from 'node:crypto';
import type { Request, Response, NextFunction } from 'express';
import type { DB } from './db.ts';

export const SESSION_COOKIE = 'rr_session';
const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000; // 30 days, renewed on use

const digest = (token: string) => createHash('sha256').update(token).digest('hex');

export function createSession(db: DB, userId: number): { token: string; expiresAt: Date } {
  const token = randomBytes(32).toString('base64url');
  const expiresAt = new Date(Date.now() + SESSION_TTL_MS);
  db.prepare('INSERT INTO sessions (id, user_id, expires_at) VALUES (?, ?, ?)').run(
    digest(token),
    userId,
    expiresAt.toISOString(),
  );
  return { token, expiresAt };
}

export function deleteSession(db: DB, token: string) {
  db.prepare('DELETE FROM sessions WHERE id = ?').run(digest(token));
}

/** Returns the user id for a live session token, renewing it when it is past half its life. */
export function resolveSession(db: DB, token: string): { userId: number; expiresAt: Date } | null {
  const id = digest(token);
  const row = db.prepare('SELECT s.user_id, s.expires_at FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.id = ? AND u.suspended_at IS NULL').get(id) as
    | { user_id: number; expires_at: string }
    | undefined;
  if (!row) return null;
  const expiresAt = new Date(row.expires_at);
  if (expiresAt.getTime() <= Date.now()) {
    db.prepare('DELETE FROM sessions WHERE id = ?').run(id);
    return null;
  }
  if (expiresAt.getTime() - Date.now() < SESSION_TTL_MS / 2) {
    const renewed = new Date(Date.now() + SESSION_TTL_MS);
    db.prepare('UPDATE sessions SET expires_at = ? WHERE id = ?').run(renewed.toISOString(), id);
    return { userId: row.user_id, expiresAt: renewed };
  }
  return { userId: row.user_id, expiresAt };
}

export function setSessionCookie(res: Response, token: string, expiresAt: Date, secure: boolean) {
  res.cookie(SESSION_COOKIE, token, {
    httpOnly: true,
    sameSite: 'lax',
    secure,
    path: '/',
    expires: expiresAt,
  });
}

export function clearSessionCookie(res: Response, secure: boolean) {
  res.clearCookie(SESSION_COOKIE, { httpOnly: true, sameSite: 'lax', secure, path: '/' });
}

declare module 'express-serve-static-core' {
  interface Request {
    userId?: number;
  }
}

/** Attaches req.userId when the request carries a valid session cookie. */
export function sessionMiddleware(db: DB, secure: boolean) {
  return (req: Request, res: Response, next: NextFunction) => {
    const token = req.cookies?.[SESSION_COOKIE];
    if (typeof token === 'string' && token) {
      const session = resolveSession(db, token);
      if (session) {
        req.userId = session.userId;
        setSessionCookie(res, token, session.expiresAt, secure);
      } else {
        clearSessionCookie(res, secure);
      }
    }
    next();
  };
}

export function requireAuth(req: Request, res: Response, next: NextFunction) {
  if (req.userId == null) {
    res.status(401).json({ error: 'Not signed in' });
    return;
  }
  next();
}
