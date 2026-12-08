import { Router } from 'express';
import type { DB } from '../db.ts';
import { transaction } from '../db.ts';
import { getDummyHash, hashPassword, verifyPassword } from '../passwords.ts';
import { clearSessionCookie, createSession, deleteSession, requireAuth, SESSION_COOKIE, setSessionCookie } from '../sessions.ts';
import { createProfile, getMe } from '../profiles.ts';
import { loginBody, signupBody } from '../validation.ts';

export function authRoutes(db: DB, secureCookies: boolean) {
  const r = Router();

  r.post('/signup', async (req, res) => {
    const body = signupBody.parse(req.body);
    const existing = db.prepare('SELECT id FROM users WHERE email = ?').get(body.email);
    if (existing) {
      res.status(409).json({ error: 'An account with that email already exists', fields: { email: 'Already registered' } });
      return;
    }
    const passwordHash = await hashPassword(body.password);
    let userId: number;
    try {
      userId = transaction(db, () => {
        const result = db.prepare('INSERT INTO users (email, password_hash) VALUES (?, ?)').run(body.email, passwordHash);
        const id = Number(result.lastInsertRowid);
        createProfile(db, id, body.displayName);
        return id;
      });
    } catch (err) {
      // Lost a race with a concurrent signup for the same email.
      if (String(err).includes('UNIQUE')) {
        res.status(409).json({ error: 'An account with that email already exists', fields: { email: 'Already registered' } });
        return;
      }
      throw err;
    }
    const { token, expiresAt } = createSession(db, userId);
    setSessionCookie(res, token, expiresAt, secureCookies);
    res.status(201).json(getMe(db, userId));
  });

  r.post('/login', async (req, res) => {
    const body = loginBody.parse(req.body);
    const user = db.prepare('SELECT id, password_hash FROM users WHERE email = ?').get(body.email) as
      | { id: number; password_hash: string }
      | undefined;
    const ok = await verifyPassword(body.password, user?.password_hash ?? (await getDummyHash()));
    if (!user || !ok) {
      res.status(401).json({ error: 'Wrong email or password' });
      return;
    }
    const { token, expiresAt } = createSession(db, user.id);
    setSessionCookie(res, token, expiresAt, secureCookies);
    res.json(getMe(db, user.id));
  });

  r.post('/logout', (req, res) => {
    const token = req.cookies?.[SESSION_COOKIE];
    if (typeof token === 'string' && token) deleteSession(db, token);
    clearSessionCookie(res, secureCookies);
    res.status(204).end();
  });

  r.get('/me', requireAuth, (req, res) => {
    res.json(getMe(db, req.userId!));
  });

  return r;
}
