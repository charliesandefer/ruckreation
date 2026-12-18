import { afterEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import { createInvite, generateCode, isInviteUsable, listInvites, normalizeCode, redeemInvite, revokeInvite, InviteError } from '../server/invites.ts';
import { makeApp, type TestContext } from './helpers.ts';

let ctx: TestContext;
afterEach(() => ctx?.cleanup());

const NOW = new Date('2026-12-18T12:00:00Z');
const signup = (c: TestContext, o: { email?: string; inviteCode?: string } = {}) =>
  request(c.app)
    .post('/api/auth/signup')
    .send({ email: o.email ?? 'a@example.com', password: 'correct horse', displayName: 'A', ...(o.inviteCode === undefined ? {} : { inviteCode: o.inviteCode }) });

describe('invite codes', () => {
  it('generates readable codes without look-alike characters', () => {
    for (let i = 0; i < 200; i++) expect(generateCode()).toMatch(/^[A-HJKMNP-Z2-9]{5}-[A-HJKMNP-Z2-9]{5}$/);
    expect(new Set(Array.from({ length: 200 }, generateCode)).size).toBe(200);
  });

  it('ignores case, spaces and dashes when typing a code', () => {
    ctx = makeApp({ inviteOnly: true });
    const { code } = createInvite(ctx.db, { now: NOW });
    expect(normalizeCode(code.toLowerCase().replace('-', ' '))).toBe(normalizeCode(code));
    expect(isInviteUsable(ctx.db, ` ${code.toLowerCase()} `, NOW)).toBe(true);
  });

  it('never stores the code itself', () => {
    ctx = makeApp({ inviteOnly: true });
    const { code } = createInvite(ctx.db, { now: NOW });
    expect(JSON.stringify(ctx.db.prepare('SELECT * FROM invites').all())).not.toContain(normalizeCode(code));
  });

  it('validates what it is given', () => {
    ctx = makeApp({ inviteOnly: true });
    expect(() => createInvite(ctx.db, { maxUses: 0 })).toThrow(/at least 1/);
    expect(() => createInvite(ctx.db, { days: -1 })).toThrow(/more than 0/);
    expect(isInviteUsable(ctx.db, '', NOW)).toBe(false);
    expect(() => redeemInvite(ctx.db, '   ', NOW)).toThrow(InviteError);
  });

  it('expires, runs out and can be revoked, and lists each state', () => {
    ctx = makeApp({ inviteOnly: true });
    const open = createInvite(ctx.db, { label: 'Sam', now: NOW });
    const short = createInvite(ctx.db, { days: 1, now: NOW });
    const once = createInvite(ctx.db, { now: NOW });
    const gone = createInvite(ctx.db, { now: NOW });
    redeemInvite(ctx.db, once.code, NOW);
    expect(revokeInvite(ctx.db, gone.id, NOW)).toBe(true);
    expect(revokeInvite(ctx.db, gone.id, NOW)).toBe(false);

    const later = new Date(NOW.getTime() + 2 * 86_400_000);
    expect(isInviteUsable(ctx.db, short.code, NOW)).toBe(true);
    expect(isInviteUsable(ctx.db, short.code, later)).toBe(false);
    expect(isInviteUsable(ctx.db, once.code, NOW)).toBe(false);
    expect(isInviteUsable(ctx.db, gone.code, NOW)).toBe(false);
    expect(isInviteUsable(ctx.db, open.code, later)).toBe(true);
    expect(listInvites(ctx.db, later).map((i) => [i.label, i.status])).toEqual([
      ['Sam', 'active'],
      [null, 'expired'],
      [null, 'used up'],
      [null, 'revoked'],
    ]);
  });

  it('allows several uses when asked, and exactly that many', () => {
    ctx = makeApp({ inviteOnly: true });
    const { code } = createInvite(ctx.db, { maxUses: 2, now: NOW });
    redeemInvite(ctx.db, code, NOW);
    redeemInvite(ctx.db, code, NOW);
    expect(() => redeemInvite(ctx.db, code, NOW)).toThrow(InviteError);
  });
});

describe('invite-only sign-up', () => {
  it('tells the sign-up page whether a code is needed', async () => {
    ctx = makeApp({ inviteOnly: true });
    expect((await request(ctx.app).get('/api/auth/signup-info')).body).toEqual({ inviteOnly: true });
    const open = makeApp({ inviteOnly: false });
    expect((await request(open.app).get('/api/auth/signup-info')).body).toEqual({ inviteOnly: false });
    open.cleanup();
  });

  it('refuses sign-up with no code, a wrong code, or a blank one, and creates nothing', async () => {
    ctx = makeApp({ inviteOnly: true });
    createInvite(ctx.db);
    for (const inviteCode of [undefined, '', '   ', 'AAAAA-BBBBB']) {
      const res = await signup(ctx, { inviteCode });
      expect(res.status).toBe(403);
      expect(res.body.fields).toEqual({ inviteCode: 'Not a valid invite code' });
    }
    expect(ctx.db.prepare('SELECT COUNT(*) AS n FROM users').get()).toEqual({ n: 0 });
  });

  it('accepts a valid code once, signs the user in, and records which invite they used', async () => {
    ctx = makeApp({ inviteOnly: true });
    const inv = createInvite(ctx.db, { label: 'Sam' });
    const res = await signup(ctx, { inviteCode: inv.code.toLowerCase() });
    expect(res.status).toBe(201);
    expect(res.headers['set-cookie']).toBeDefined();
    expect(ctx.db.prepare('SELECT invite_id FROM users').get()).toEqual({ invite_id: inv.id });
    expect(listInvites(ctx.db)[0]).toMatchObject({ uses: 1, status: 'used up' });

    const again = await signup(ctx, { email: 'b@example.com', inviteCode: inv.code });
    expect(again.status).toBe(403);
    expect(ctx.db.prepare('SELECT COUNT(*) AS n FROM users').get()).toEqual({ n: 1 });
  });

  it('does not burn a code when the sign-up itself fails', async () => {
    ctx = makeApp({ inviteOnly: true });
    const inv = createInvite(ctx.db, { maxUses: 2 });
    expect((await signup(ctx, { inviteCode: inv.code })).status).toBe(201);
    expect((await signup(ctx, { inviteCode: inv.code })).status).toBe(409); // same email
    expect(listInvites(ctx.db)[0].uses).toBe(1);
    expect((await signup(ctx, { email: 'b@example.com', inviteCode: inv.code })).status).toBe(201);
  });

  it('checks the code before anything else, so strangers can’t probe which emails are registered', async () => {
    ctx = makeApp({ inviteOnly: true });
    const inv = createInvite(ctx.db);
    await signup(ctx, { inviteCode: inv.code });
    const probe = await signup(ctx, { inviteCode: 'WRONG-WRONG' });
    expect(probe.status).toBe(403); // not 409 "already registered"
  });

  it('lets exactly one of two simultaneous sign-ups have a single-use code', async () => {
    ctx = makeApp({ inviteOnly: true });
    const inv = createInvite(ctx.db);
    const [a, b] = await Promise.all([
      signup(ctx, { email: 'a@example.com', inviteCode: inv.code }),
      signup(ctx, { email: 'b@example.com', inviteCode: inv.code }),
    ]);
    expect([a.status, b.status].sort()).toEqual([201, 403]);
    expect(ctx.db.prepare('SELECT COUNT(*) AS n FROM users').get()).toEqual({ n: 1 });
  });

  it('a revoked code stops working but keeps the accounts made with it', async () => {
    ctx = makeApp({ inviteOnly: true });
    const inv = createInvite(ctx.db, { maxUses: 5 });
    expect((await signup(ctx, { inviteCode: inv.code })).status).toBe(201);
    revokeInvite(ctx.db, inv.id);
    expect((await signup(ctx, { email: 'b@example.com', inviteCode: inv.code })).status).toBe(403);
    expect(ctx.db.prepare('SELECT COUNT(*) AS n FROM users').get()).toEqual({ n: 1 });
  });

  it('does not affect logging in, and open sign-up still works when invites are off', async () => {
    ctx = makeApp({ inviteOnly: true });
    const inv = createInvite(ctx.db);
    await signup(ctx, { inviteCode: inv.code });
    expect((await request(ctx.app).post('/api/auth/login').send({ email: 'a@example.com', password: 'correct horse' })).status).toBe(200);
    const open = makeApp({ inviteOnly: false });
    expect((await signup(open)).status).toBe(201);
    open.cleanup();
  });
});
