import { Router } from 'express';
import type { DB } from '../db.ts';
import { transaction } from '../db.ts';
import { getDummyHash, hashPassword, verifyPassword } from '../passwords.ts';
import { clearSessionCookie, createSession, deleteSession, requireAuth, SESSION_COOKIE, setSessionCookie } from '../sessions.ts';
import { createProfile, getMe } from '../profiles.ts';
import { loginBody, signupBody, forgotBody, resetBody, deleteAccountBody, verifyBody } from '../validation.ts';
import { deleteAccount, requestPasswordReset, resetPassword, sendVerification, verifyEmail } from '../accounts.ts';
import type { Mailer } from '../mailer.ts';
import { rateLimit, type AuthLimits } from '../rateLimit.ts';
import { InviteError, isInviteUsable, redeemInvite } from '../invites.ts';

export interface AuthRouteOptions {
  uploadDir: string;
  mailer?: Mailer | null;
  /** Public address of the app, used in reset links. */
  appUrl?: string | null;
  /** Per-address attempt limits; omit for none (tests). */
  limits?: AuthLimits;
  /** Whether new accounts must confirm their email (needs a mailer and appUrl). */
  verification?: boolean;
  /** Sign-up needs an invite code (see server/invites.ts). */
  inviteOnly?: boolean;
  now?: () => Date;
}

export function authRoutes(db: DB, secureCookies: boolean, opts: AuthRouteOptions) {
  const r = Router();
  const limits = opts.limits ?? {};
  const now = opts.now ?? (() => new Date());
  const mailer = opts.mailer ?? null;
  const appUrl = opts.appUrl ?? null;
  // Email verification is on only when emails can actually be sent; otherwise nobody could ever confirm.
  const verification = (opts.verification ?? true) && Boolean(mailer && appUrl);

  const inviteOnly = opts.inviteOnly ?? false;

  // Lets the sign-up page know whether to ask for a code.
  r.get('/signup-info', (_req, res) => {
    res.json({ inviteOnly });
  });

  r.post('/signup', rateLimit(limits.signup), async (req, res) => {
    const body = signupBody.parse(req.body);
    const inviteCode = body.inviteCode ?? '';
    // Checked first, so someone without a code learns nothing else (not even whether an email is registered).
    if (inviteOnly && !isInviteUsable(db, inviteCode, now())) {
      res.status(403).json({ error: new InviteError().message, fields: { inviteCode: 'Not a valid invite code' } });
      return;
    }
    const existing = db.prepare('SELECT id FROM users WHERE email = ?').get(body.email);
    if (existing) {
      res.status(409).json({ error: 'An account with that email already exists', fields: { email: 'Already registered' } });
      return;
    }
    const passwordHash = await hashPassword(body.password);
    let userId: number;
    try {
      userId = transaction(db, () => {
        const result = db
          .prepare('INSERT INTO users (email, password_hash, email_verified_at) VALUES (?, ?, ?)')
          .run(body.email, passwordHash, verification ? null : now().toISOString());
        const id = Number(result.lastInsertRowid);
        if (inviteOnly) {
          const inviteId = redeemInvite(db, inviteCode, now());
          db.prepare('UPDATE users SET invite_id = ? WHERE id = ?').run(inviteId, id);
        }
        createProfile(db, id, body.displayName);
        return id;
      });
    } catch (err) {
      // Someone else used the last use of this code between the check and the sign-up.
      if (err instanceof InviteError) {
        res.status(403).json({ error: err.message, fields: { inviteCode: 'Not a valid invite code' } });
        return;
      }
      // Lost a race with a concurrent signup for the same email.
      if (String(err).includes('UNIQUE')) {
        res.status(409).json({ error: 'An account with that email already exists', fields: { email: 'Already registered' } });
        return;
      }
      throw err;
    }
    if (verification) sendVerification(db, userId, { mailer, appUrl, now: now() })?.catch((e) => console.error('[auth] could not send the verification email:', (e as Error).message));
    const { token, expiresAt } = createSession(db, userId);
    setSessionCookie(res, token, expiresAt, secureCookies);
    res.status(201).json(getMe(db, userId));
  });

  r.post('/login', rateLimit(limits.login), async (req, res) => {
    const body = loginBody.parse(req.body);
    const user = db.prepare('SELECT id, password_hash, suspended_at FROM users WHERE email = ?').get(body.email) as
      | { id: number; password_hash: string; suspended_at: string | null }
      | undefined;
    const ok = await verifyPassword(body.password, user?.password_hash ?? (await getDummyHash()));
    if (!user || !ok) {
      res.status(401).json({ error: 'Wrong email or password' });
      return;
    }
    if (user.suspended_at) {
      res.status(403).json({ error: 'This account has been suspended.' });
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

  // Always answers the same way, whether or not the email has an account.
  r.post('/forgot', rateLimit(limits.forgot), (req, res) => {
    const { email } = forgotBody.parse(req.body);
    const sending = requestPasswordReset(db, email, { mailer, appUrl, now: now() });
    sending?.catch((e) => console.error('[auth] could not send the reset email:', (e as Error).message));
    res.status(202).json({ message: 'If that email has an account, a reset link is on its way. It expires in 1 hour.' });
  });

  r.post('/reset', rateLimit(limits.reset), async (req, res) => {
    const { token, password } = resetBody.parse(req.body);
    await resetPassword(db, token, password, { mailer, now: now() });
    res.status(204).end();
  });

  r.post('/verify-email', rateLimit(limits.reset), (req, res) => {
    const { token } = verifyBody.parse(req.body);
    verifyEmail(db, token, now());
    res.status(204).end();
  });

  r.post('/resend-verification', requireAuth, rateLimit(limits.forgot, (req) => `user:${req.userId}`), (req, res) => {
    sendVerification(db, req.userId!, { mailer, appUrl, now: now() })?.catch((e) => console.error('[auth] could not send the verification email:', (e as Error).message));
    res.status(202).json({ message: 'If your email still needs confirming, a new link is on its way.' });
  });

  r.delete('/account', requireAuth, rateLimit(limits.deleteAccount, (req) => `user:${req.userId}`), async (req, res) => {
    const { password } = deleteAccountBody.parse(req.body);
    await deleteAccount(db, req.userId!, password, opts.uploadDir);
    clearSessionCookie(res, secureCookies);
    res.status(204).end();
  });

  r.get('/me', requireAuth, (req, res) => {
    res.json(getMe(db, req.userId!));
  });

  return r;
}
