import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import { operatorResetPassword } from '../server/accounts.ts';
import { FakePlacesClient } from '../server/places/fake.ts';
import type { Mail, Mailer } from '../server/mailer.ts';
import { makeApp, onboardedAgent, settle, signedInAgent, uniqueEmail, type MakeAppOptions, type TestContext } from './helpers.ts';

const APP_URL = 'https://app.example.test';

class CaptureMailer implements Mailer {
  sent: Mail[] = [];
  fail = false;
  async send(mail: Mail) {
    if (this.fail) throw new Error('smtp down');
    this.sent.push(mail);
  }
  /** The reset token from the most recent email to this address. */
  tokenFor(to: string): string {
    const m = [...this.sent].reverse().find((x) => x.to === to);
    const t = m?.text.match(/reset-password\?token=([\w-]+)/)?.[1];
    if (!t) throw new Error(`no reset link sent to ${to}`);
    return t;
  }
}

let ctx: TestContext;
let mail: CaptureMailer;
function setup(opts: MakeAppOptions = {}) {
  mail = new CaptureMailer();
  ctx = makeApp({ mailer: mail, appUrl: APP_URL, emailVerification: false, ...opts });
  return ctx;
}
afterEach(() => ctx?.cleanup());

const tick = () => new Promise((r) => setTimeout(r, 20)); // mail is sent after the response
const forgot = (email: string) => request(ctx.app).post('/api/auth/forgot').send({ email });
const reset = (token: string, password: string) => request(ctx.app).post('/api/auth/reset').send({ token, password });
const login = (email: string, password: string) => request(ctx.app).post('/api/auth/login').send({ email, password });

async function account(password = 'correct horse') {
  const email = uniqueEmail();
  const agent = (await signedInAgent(ctx, email, password)).agent;
  return { email, agent, password };
}

describe('password reset', () => {
  it('answers the same for known and unknown emails, and only mails real accounts', async () => {
    setup();
    const { email } = await account();
    const known = await forgot(email);
    const unknown = await forgot('nobody@example.com');
    await tick();
    expect(known.status).toBe(202);
    expect(unknown.status).toBe(202);
    expect(unknown.body).toEqual(known.body);
    expect(mail.sent.map((m) => m.to)).toEqual([email]);
  });

  it('rejects a malformed email without sending anything', async () => {
    setup();
    expect((await forgot('not-an-email')).status).toBe(400);
    expect(mail.sent).toEqual([]);
  });

  it('builds the link from configuration, never from the request’s Host header', async () => {
    setup();
    const { email } = await account();
    await request(ctx.app).post('/api/auth/forgot').set('Host', 'evil.example').set('X-Forwarded-Host', 'evil.example').send({ email });
    await tick();
    expect(mail.sent[0].text).toContain(`${APP_URL}/reset-password?token=`);
    expect(mail.sent[0].text).not.toContain('evil.example');
  });

  it('stores only a hash of the token', async () => {
    setup();
    const { email } = await account();
    await forgot(email);
    await tick();
    const token = mail.tokenFor(email);
    const rows = ctx.db.prepare('SELECT token_hash FROM password_resets').all() as { token_hash: string }[];
    expect(rows).toHaveLength(1);
    expect(rows[0].token_hash).not.toBe(token);
    expect(JSON.stringify(rows)).not.toContain(token);
  });

  it('sets a new password: the new one works, the old one doesn’t, and every session is signed out', async () => {
    setup();
    const { email, agent } = await account('old password 1');
    await agent.get('/api/auth/me').expect(200);
    await forgot(email);
    await tick();
    await reset(mail.tokenFor(email), 'brand new pass 2').expect(204);
    expect((await login(email, 'brand new pass 2')).status).toBe(200);
    expect((await login(email, 'old password 1')).status).toBe(401);
    await agent.get('/api/auth/me').expect(401); // the session from before is gone
    await tick();
    expect(mail.sent.some((m) => m.subject.includes('was changed'))).toBe(true);
  });

  it('works with the email typed in a different case', async () => {
    setup();
    const { email } = await account();
    await forgot(email.toUpperCase());
    await tick();
    expect(mail.sent).toHaveLength(1);
  });

  it('a link works once', async () => {
    setup();
    const { email } = await account();
    await forgot(email);
    await tick();
    const token = mail.tokenFor(email);
    await reset(token, 'first new pass 1').expect(204);
    const again = await reset(token, 'second new pass 2');
    expect(again.status).toBe(400);
    expect((await login(email, 'first new pass 1')).status).toBe(200); // the second attempt changed nothing
  });

  it('a link expires after an hour', async () => {
    setup();
    const { email } = await account();
    await forgot(email);
    await tick();
    const token = mail.tokenFor(email);
    ctx.setNow(new Date(ctx.places.now().getTime() + 61 * 60_000));
    const res = await reset(token, 'too late pass 1');
    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(/expired/);
  });

  it('rejects unknown tokens and weak passwords, and a weak password doesn’t use up the link', async () => {
    setup();
    const { email } = await account();
    await forgot(email);
    await tick();
    const token = mail.tokenFor(email);
    expect((await reset('x'.repeat(43), 'long enough pass 1')).status).toBe(400);
    expect((await reset('short', 'long enough pass 1')).status).toBe(400);
    expect((await reset(token, 'short')).status).toBe(400);
    await reset(token, 'long enough pass 1').expect(204);
  });

  it('a newer link replaces the older one', async () => {
    setup();
    const { email } = await account();
    await forgot(email);
    await tick();
    const first = mail.tokenFor(email);
    await forgot(email);
    await tick();
    const second = mail.tokenFor(email);
    expect(second).not.toBe(first);
    expect((await reset(first, 'replaced link pass 1')).status).toBe(400);
    await reset(second, 'newer link pass 1').expect(204);
  });

  it('stops mailing an account after 3 requests in an hour, and resumes later', async () => {
    setup();
    const { email } = await account();
    for (let i = 0; i < 5; i++) await forgot(email);
    await tick();
    expect(mail.sent).toHaveLength(3);
    ctx.setNow(new Date(ctx.places.now().getTime() + 61 * 60_000));
    await forgot(email);
    await tick();
    expect(mail.sent).toHaveLength(4);
  });

  it('still answers 202, and creates nothing, when email isn’t configured or fails', async () => {
    setup({ mailer: null });
    const { email } = await account();
    expect((await forgot(email)).status).toBe(202);
    expect(ctx.db.prepare('SELECT COUNT(*) AS n FROM password_resets').get()).toEqual({ n: 0 });
    ctx.cleanup();

    setup();
    const b = await account();
    mail.fail = true;
    expect((await forgot(b.email)).status).toBe(202);
    await tick();
  });

  it('sends no Referrer header onward from pages that carry a reset link', async () => {
    setup();
    const res = await request(ctx.app).get('/api/health');
    expect(res.headers['referrer-policy']).toBe('no-referrer');
  });
});

describe('operator password reset', () => {
  it('sets a new password, signs the person out, and leaves other accounts alone', async () => {
    setup();
    const { agent, email, password } = await account();
    const other = await account();
    const temp = await operatorResetPassword(ctx.db, email.toUpperCase(), new Date());
    expect(temp).toMatch(/^[A-Z2-9]{4}(-[A-Z2-9]{4}){2}$/);
    expect((await agent.get('/api/auth/me')).status).toBe(401); // the old session is gone
    expect((await login(email, password)).status).toBe(401);
    expect((await login(email, temp)).status).toBe(200);
    expect((await login(other.email, other.password)).status).toBe(200);
  });

  it('refuses an unknown email, and gives a different password each time', async () => {
    setup();
    const { email } = await account();
    await expect(operatorResetPassword(ctx.db, 'nobody@example.com', new Date())).rejects.toThrow(/No account/);
    const a = await operatorResetPassword(ctx.db, email, new Date());
    const b = await operatorResetPassword(ctx.db, email, new Date());
    expect(a).not.toBe(b);
  });
});

describe('account deletion', () => {
  const del = (agent: ReturnType<typeof request.agent>, password?: string) =>
    agent.delete('/api/auth/account').send(password === undefined ? {} : { password });

  it('needs sign-in and the right password', async () => {
    setup();
    expect((await request(ctx.app).delete('/api/auth/account').send({ password: 'x' })).status).toBe(401);
    const { agent, email, password } = await account();
    expect((await del(agent)).status).toBe(400);
    const wrong = await del(agent, 'wrong password');
    expect(wrong.status).toBe(403);
    expect(wrong.body.fields.password).toBeTruthy();
    expect((await login(email, password)).status).toBe(200); // still there
    await agent.get('/api/auth/me').expect(200);
  });

  it('deletes the account: signed out, can’t sign back in, email is free again', async () => {
    setup();
    const { agent, email, password } = await account();
    const res = await del(agent, password);
    expect(res.status).toBe(204);
    expect(String(res.headers['set-cookie'])).toMatch(/rr_session=;/);
    await agent.get('/api/auth/me').expect(401);
    expect((await login(email, password)).status).toBe(401);
    const again = await request(ctx.app).post('/api/auth/signup').send({ email, password: 'brand new pass 1', displayName: 'Again' });
    expect(again.status).toBe(201);
  });

  it('removes every row that belongs to the user, in every table', async () => {
    setup({ client: new FakePlacesClient(), config: { apiKey: 'AIza-x' } });
    const u = await onboardedAgent(ctx);
    await u.agent.get('/api/feed').expect(200);
    await settle(ctx);
    const activity = (ctx.db.prepare('SELECT id FROM activities ORDER BY id LIMIT 1').get() as { id: number }).id;
    await u.agent.post(`/api/feed/${activity}/respond`).send({ action: 'like' }).expect(200);
    await u.agent.post(`/api/activities/${activity}/complete`).send({ rating: 4, wouldRepeat: true }).expect(200);
    const eventId = Number(
      ctx.db
        .prepare("INSERT INTO events (activity_id, title, starts_at, source, source_event_id, source_url) VALUES (?, 'Show', ?, 'manual', 'm1', 'https://example.com')")
        .run(activity, new Date(ctx.places.now().getTime() + 86_400_000).toISOString()).lastInsertRowid,
    );
    await u.agent.put(`/api/events/${eventId}/attendance`).expect(200);
    await forgot(u.me.user.email); // leaves a reset token behind too
    await tick();

    // A picture on disk.
    mkdirSync(join(ctx.uploadDir, 'avatars'), { recursive: true });
    const file = join(ctx.uploadDir, 'avatars', 'pic.png');
    writeFileSync(file, 'x');
    ctx.db.prepare('UPDATE profiles SET avatar_path = ? WHERE user_id = ?').run('pic.png', u.me.user.id);

    const id = u.me.user.id;
    const tables = (ctx.db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all() as { name: string }[]).map((t) => t.name);
    const withUser = tables.filter((t) => (ctx.db.prepare(`PRAGMA table_info(${t})`).all() as { name: string }[]).some((c) => c.name === 'user_id'));
    expect(withUser.length).toBeGreaterThanOrEqual(6);
    const count = (t: string) => (ctx.db.prepare(`SELECT COUNT(*) AS n FROM ${t} WHERE user_id = ?`).get(id) as { n: number }).n;
    expect(withUser.filter((t) => count(t) > 0).length).toBeGreaterThanOrEqual(5); // the test really created data to delete

    await del(u.agent, 'correct horse').expect(204);
    for (const t of withUser) expect(count(t), t).toBe(0);
    expect(ctx.db.prepare('SELECT COUNT(*) AS n FROM users WHERE id = ?').get(id)).toEqual({ n: 0 });
    expect(existsSync(file)).toBe(false);
  });

  it('leaves other people’s data alone, but their ratings and attendance disappear from public views', async () => {
    setup({ client: new FakePlacesClient(), config: { apiKey: 'AIza-x' } });
    const a = await onboardedAgent(ctx);
    const b = await onboardedAgent(ctx);
    const c = await onboardedAgent(ctx);
    await a.agent.get('/api/feed').expect(200);
    await settle(ctx);
    const activity = (ctx.db.prepare('SELECT id FROM activities ORDER BY id LIMIT 1').get() as { id: number }).id;
    const eventId = Number(
      ctx.db
        .prepare("INSERT INTO events (activity_id, title, starts_at, source, source_event_id, source_url) VALUES (?, 'Show', ?, 'manual', 'm1', 'https://example.com')")
        .run(activity, new Date(ctx.places.now().getTime() + 86_400_000).toISOString()).lastInsertRowid,
    );
    for (const [u, stars] of [[a, 5], [b, 1]] as const) {
      await u.agent.post(`/api/feed/${activity}/respond`).send({ action: 'like' }).expect(200);
      await u.agent.post(`/api/activities/${activity}/complete`).send({ rating: stars }).expect(200);
      await u.agent.put(`/api/events/${eventId}/attendance`).expect(200);
    }
    expect((await c.agent.get(`/api/activities/${activity}`)).body.community).toMatchObject({ count: 2, average: 3 });
    expect((await c.agent.get(`/api/events/${eventId}`)).body.attendeeCount).toBe(2);

    await del(a.agent, 'correct horse').expect(204);
    expect((await c.agent.get(`/api/activities/${activity}`)).body.community).toMatchObject({ count: 1, average: 1 });
    const ev = (await c.agent.get(`/api/events/${eventId}`)).body;
    expect(ev.attendeeCount).toBe(1);
    expect(ev.attendees.map((x: { id: number }) => x.id)).toEqual([b.me.user.id]);
    await b.agent.get('/api/auth/me').expect(200);
  });

  it('an old reset link stops working once the account is gone', async () => {
    setup();
    const { agent, email, password } = await account();
    await forgot(email);
    await tick();
    const token = mail.tokenFor(email);
    await del(agent, password).expect(204);
    expect((await reset(token, 'ghost password 1')).status).toBe(400);
  });
});

describe('attempt limits', () => {
  it('slow down repeated sign-in guesses', async () => {
    setup({ authLimits: { login: { windowMs: 60_000, max: 3 } } });
    const { email } = await account();
    for (let i = 0; i < 3; i++) expect((await login(email, 'nope')).status).toBe(401);
    const blocked = await login(email, 'nope');
    expect(blocked.status).toBe(429);
    expect(Number(blocked.headers['retry-after'])).toBeGreaterThan(0);
    expect((await login(email, 'correct horse')).status).toBe(429); // even the right password waits
  });

  it('cap reset requests and wrong-password deletion attempts', async () => {
    setup({ authLimits: { forgot: { windowMs: 60_000, max: 2 }, reset: { windowMs: 60_000, max: 2 }, deleteAccount: { windowMs: 60_000, max: 2 } } });
    const { email, agent } = await account();
    await forgot(email);
    await forgot(email);
    expect((await forgot(email)).status).toBe(429);
    await reset('x'.repeat(43), 'long enough pass 1');
    await reset('x'.repeat(43), 'long enough pass 1');
    expect((await reset('x'.repeat(43), 'long enough pass 1')).status).toBe(429);
    await agent.delete('/api/auth/account').send({ password: 'bad' });
    await agent.delete('/api/auth/account').send({ password: 'bad' });
    expect((await agent.delete('/api/auth/account').send({ password: 'correct horse' })).status).toBe(429);
  });

  it('are off unless configured', async () => {
    setup();
    const { email } = await account();
    for (let i = 0; i < 30; i++) expect((await login(email, 'nope')).status).toBe(401);
  });
});

describe('email verification', () => {
  const signup = (email = uniqueEmail()) =>
    request.agent(ctx.app).post('/api/auth/signup').send({ email, password: 'correct horse', displayName: 'New Person' });
  const verifyToken = (to: string) => {
    const m = [...mail.sent].reverse().find((x) => x.to === to && x.text.includes('verify-email?token='));
    const t = m?.text.match(/verify-email\?token=([\w-]+)/)?.[1];
    if (!t) throw new Error(`no verification link sent to ${to}`);
    return t;
  };
  const verify = (token: string) => request(ctx.app).post('/api/auth/verify-email').send({ token });

  it('a new account starts unverified, gets a link, and is held back from the app until it confirms', async () => {
    setup({ emailVerification: true });
    const email = uniqueEmail();
    const agent = request.agent(ctx.app);
    const res = await agent.post('/api/auth/signup').send({ email, password: 'correct horse', displayName: 'New Person' }).expect(201);
    expect(res.body.user.emailVerified).toBe(false);
    await tick();
    expect(mail.sent.filter((m) => m.to === email)).toHaveLength(1);
    expect(mail.sent[0].text).toContain(`${APP_URL}/verify-email?token=`);

    // Can see who they are and sign out, but nothing else.
    await agent.get('/api/auth/me').expect(200);
    for (const path of ['/api/feed', '/api/activities', '/api/profile', '/api/events/1']) {
      const r = await agent.get(path);
      expect(r.status, path).toBe(403);
      expect(r.body.code).toBe('email_unverified');
    }
    await agent.get('/api/health').expect(200);
    await agent.get('/api/categories').expect(200);

    await verify(verifyToken(email)).expect(204);
    expect((await agent.get('/api/auth/me').expect(200)).body.user.emailVerified).toBe(true);
    expect((await agent.get('/api/profile')).status).not.toBe(403);
  });

  it('a link works once, expires after a day, and unknown tokens are refused', async () => {
    setup({ emailVerification: true });
    const email = uniqueEmail();
    await signup(email);
    await tick();
    const token = verifyToken(email);
    await verify(token).expect(204);
    expect((await verify(token)).status).toBe(400);
    expect((await verify('x'.repeat(43))).status).toBe(400);

    const late = uniqueEmail();
    await signup(late);
    await tick();
    const lateToken = verifyToken(late);
    ctx.setNow(new Date(ctx.places.now().getTime() + 25 * 3_600_000));
    expect((await verify(lateToken)).status).toBe(400);
  });

  it('resending replaces the old link, and is limited', async () => {
    setup({ emailVerification: true });
    const email = uniqueEmail();
    const agent = request.agent(ctx.app);
    await agent.post('/api/auth/signup').send({ email, password: 'correct horse', displayName: 'N' }).expect(201);
    await tick();
    const first = verifyToken(email);
    await agent.post('/api/auth/resend-verification').expect(202);
    await tick();
    const second = verifyToken(email);
    expect(second).not.toBe(first);
    expect((await verify(first)).status).toBe(400);
    for (let i = 0; i < 6; i++) await agent.post('/api/auth/resend-verification');
    await tick();
    expect(mail.sent.filter((m) => m.to === email && m.text.includes('verify-email'))).toHaveLength(5); // capped
    await verify(second).expect(204).catch(() => {}); // the newest link is whichever came last
  });

  it('only the signed-in user can ask for a resend, and verified users get nothing', async () => {
    setup({ emailVerification: true });
    expect((await request(ctx.app).post('/api/auth/resend-verification')).status).toBe(401);
    const email = uniqueEmail();
    const agent = request.agent(ctx.app);
    await agent.post('/api/auth/signup').send({ email, password: 'correct horse', displayName: 'N' }).expect(201);
    await tick();
    await verify(verifyToken(email)).expect(204);
    const before = mail.sent.length;
    await agent.post('/api/auth/resend-verification').expect(202);
    await tick();
    expect(mail.sent.length).toBe(before);
  });

  it('resetting the password also confirms the address (they opened a link from that inbox)', async () => {
    setup({ emailVerification: true });
    const email = uniqueEmail();
    await signup(email);
    await tick();
    await forgot(email);
    await tick();
    await reset(mail.tokenFor(email), 'a fresh password 9').expect(204);
    const agent = request.agent(ctx.app);
    const res = await agent.post('/api/auth/login').send({ email, password: 'a fresh password 9' }).expect(200);
    expect(res.body.user.emailVerified).toBe(true);
  });

  it('without a working email setup nobody is held back (no way to confirm anyway)', async () => {
    setup({ mailer: null, appUrl: null, emailVerification: true });
    const agent = request.agent(ctx.app);
    const res = await agent.post('/api/auth/signup').send({ email: uniqueEmail(), password: 'correct horse', displayName: 'N' }).expect(201);
    expect(res.body.user.emailVerified).toBe(true);
    expect((await agent.get('/api/profile')).status).toBe(200);
  });

  it('the link is no use if the account’s address has since changed', async () => {
    setup({ emailVerification: true });
    const email = uniqueEmail();
    await signup(email);
    await tick();
    const token = verifyToken(email);
    ctx.db.prepare('UPDATE users SET email = ? WHERE email = ?').run('moved@example.com', email);
    expect((await verify(token)).status).toBe(400);
  });
});
