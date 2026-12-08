import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import { hashPassword, verifyPassword } from '../server/passwords.ts';
import { makeApp, signedInAgent, uniqueEmail, type TestContext } from './helpers.ts';

describe('password hashing', () => {
  it('produces a salted scrypt hash that is not the password', async () => {
    const hash = await hashPassword('hunter2-hunter2');
    expect(hash).not.toContain('hunter2');
    expect(hash).toMatch(/^scrypt\$\d+\$\d+\$\d+\$[A-Za-z0-9+/=]+\$[A-Za-z0-9+/=]+$/);
  });

  it('salts every hash differently', async () => {
    const [a, b] = await Promise.all([hashPassword('same password'), hashPassword('same password')]);
    expect(a).not.toBe(b);
  });

  it('verifies the right password and rejects the wrong one', async () => {
    const hash = await hashPassword('right password');
    expect(await verifyPassword('right password', hash)).toBe(true);
    expect(await verifyPassword('wrong password', hash)).toBe(false);
    expect(await verifyPassword('Right password', hash)).toBe(false);
  });

  it('rejects malformed stored hashes instead of throwing', async () => {
    expect(await verifyPassword('anything', 'plaintext')).toBe(false);
    expect(await verifyPassword('anything', 'bcrypt$1$2$3$4$5')).toBe(false);
  });
});

describe('auth API', () => {
  let ctx: TestContext;
  beforeEach(() => {
    ctx = makeApp();
  });
  afterEach(() => ctx.cleanup());

  describe('signup', () => {
    it('creates the account, a profile and a session', async () => {
      const agent = request.agent(ctx.app);
      const res = await agent
        .post('/api/auth/signup')
        .send({ email: '  New.Person@Example.COM ', password: 'longenough', displayName: ' Sam ' });
      expect(res.status).toBe(201);
      expect(res.body.user.email).toBe('new.person@example.com');
      expect(res.body.profile).toMatchObject({ displayName: 'Sam', onboardingCompleted: false, location: null });
      expect(res.headers['set-cookie']?.[0]).toMatch(/rr_session=.+; .*HttpOnly/i);

      const me = await agent.get('/api/auth/me');
      expect(me.status).toBe(200);
      expect(me.body.user.email).toBe('new.person@example.com');
    });

    it('stores a hash, never the plaintext password, and never returns it', async () => {
      const res = await request(ctx.app)
        .post('/api/auth/signup')
        .send({ email: 'hash@example.com', password: 'super-secret-pw', displayName: 'H' });
      expect(JSON.stringify(res.body)).not.toMatch(/super-secret-pw|password|scrypt/);
      const row = ctx.db.prepare('SELECT password_hash FROM users WHERE email = ?').get('hash@example.com') as {
        password_hash: string;
      };
      expect(row.password_hash).not.toContain('super-secret-pw');
      expect(row.password_hash.startsWith('scrypt$')).toBe(true);
      expect(await verifyPassword('super-secret-pw', row.password_hash)).toBe(true);
    });

    it.each([
      ['not-an-email', 'email'],
      ['missing-at.example.com', 'email'],
      ['spaces in@example.com', 'email'],
      ['', 'email'],
    ])('rejects invalid email %j', async (email, field) => {
      const res = await request(ctx.app).post('/api/auth/signup').send({ email, password: 'longenough', displayName: 'X' });
      expect(res.status).toBe(400);
      expect(res.body.fields).toHaveProperty(field);
    });

    it('rejects passwords shorter than 8 characters', async () => {
      const res = await request(ctx.app)
        .post('/api/auth/signup')
        .send({ email: uniqueEmail(), password: 'short7!', displayName: 'X' });
      expect(res.status).toBe(400);
      expect(res.body.fields.password).toMatch(/at least 8/);
    });

    it('rejects absurdly long passwords', async () => {
      const res = await request(ctx.app)
        .post('/api/auth/signup')
        .send({ email: uniqueEmail(), password: 'x'.repeat(129), displayName: 'X' });
      expect(res.status).toBe(400);
      expect(res.body.fields).toHaveProperty('password');
    });

    it('requires a display name', async () => {
      const res = await request(ctx.app)
        .post('/api/auth/signup')
        .send({ email: uniqueEmail(), password: 'longenough', displayName: '   ' });
      expect(res.status).toBe(400);
      expect(res.body.fields).toHaveProperty('displayName');
    });

    it('rejects a duplicate email regardless of case', async () => {
      await request(ctx.app).post('/api/auth/signup').send({ email: 'dup@example.com', password: 'longenough', displayName: 'A' });
      const res = await request(ctx.app)
        .post('/api/auth/signup')
        .send({ email: 'DUP@example.com', password: 'longenough', displayName: 'B' });
      expect(res.status).toBe(409);
      const count = ctx.db.prepare('SELECT COUNT(*) AS n FROM users').get() as { n: number };
      expect(count.n).toBe(1);
    });

    it('rejects malformed JSON cleanly', async () => {
      const res = await request(ctx.app).post('/api/auth/signup').set('Content-Type', 'application/json').send('{"email":');
      expect(res.status).toBe(400);
    });
  });

  describe('login', () => {
    it('logs in with the right password (email is case-insensitive)', async () => {
      const { email, password } = await signedInAgent(ctx);
      const agent = request.agent(ctx.app);
      const res = await agent.post('/api/auth/login').send({ email: email.toUpperCase(), password });
      expect(res.status).toBe(200);
      expect(res.body.user.email).toBe(email);
      expect((await agent.get('/api/auth/me')).status).toBe(200);
    });

    it('refuses a wrong password with a generic message and no session', async () => {
      const { email } = await signedInAgent(ctx);
      const res = await request(ctx.app).post('/api/auth/login').send({ email, password: 'wrong password' });
      expect(res.status).toBe(401);
      expect(res.body.error).toBe('Wrong email or password');
      expect(res.headers['set-cookie']).toBeUndefined();
    });

    it('gives the same answer for an unknown email', async () => {
      const res = await request(ctx.app).post('/api/auth/login').send({ email: 'nobody@example.com', password: 'whatever1' });
      expect(res.status).toBe(401);
      expect(res.body.error).toBe('Wrong email or password');
    });

    it('validates that both fields are present', async () => {
      const res = await request(ctx.app).post('/api/auth/login').send({ email: 'a@b.co' });
      expect(res.status).toBe(400);
      expect(res.body.fields).toHaveProperty('password');
    });
  });

  describe('sessions and logout', () => {
    it('rejects unauthenticated requests to protected routes', async () => {
      expect((await request(ctx.app).get('/api/auth/me')).status).toBe(401);
      expect((await request(ctx.app).get('/api/profile')).status).toBe(401);
      expect((await request(ctx.app).patch('/api/profile').send({ budgetLevel: 2 })).status).toBe(401);
    });

    it('rejects a forged session cookie', async () => {
      const res = await request(ctx.app).get('/api/auth/me').set('Cookie', 'rr_session=forged-token');
      expect(res.status).toBe(401);
    });

    it('stores only a digest of the session token', async () => {
      const agent = request.agent(ctx.app);
      const res = await agent.post('/api/auth/signup').send({ email: uniqueEmail(), password: 'longenough', displayName: 'S' });
      const token = /rr_session=([^;]+)/.exec(res.headers['set-cookie'][0])![1];
      const rows = ctx.db.prepare('SELECT id FROM sessions').all() as { id: string }[];
      expect(rows).toHaveLength(1);
      expect(rows[0].id).not.toBe(token);
    });

    it('logout ends the session server-side, even if the cookie is replayed', async () => {
      const agent = request.agent(ctx.app);
      const res = await agent.post('/api/auth/signup').send({ email: uniqueEmail(), password: 'longenough', displayName: 'S' });
      const cookie = res.headers['set-cookie'][0].split(';')[0];

      expect((await agent.post('/api/auth/logout')).status).toBe(204);
      expect((await agent.get('/api/auth/me')).status).toBe(401);
      expect((await request(ctx.app).get('/api/auth/me').set('Cookie', cookie)).status).toBe(401);
    });

    it('expired sessions are refused and cleaned up', async () => {
      const { agent } = await signedInAgent(ctx);
      ctx.db.prepare("UPDATE sessions SET expires_at = '2000-01-01T00:00:00.000Z'").run();
      expect((await agent.get('/api/auth/me')).status).toBe(401);
      expect((ctx.db.prepare('SELECT COUNT(*) AS n FROM sessions').get() as { n: number }).n).toBe(0);
    });
  });
});
