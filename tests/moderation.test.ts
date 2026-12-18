import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import { FakePlacesClient } from '../server/places/fake.ts';
import { hideReview, listReports, ModerationError, removePicture, renameUser, resolveReport, suspendUser, unsuspendUser } from '../server/moderation.ts';
import type { ActivityDetail, EventView, FeedState } from '../shared/constants.ts';
import { makeApp, onboardedAgent, settle, type TestContext } from './helpers.ts';

let ctx: TestContext;
beforeEach(() => {
  ctx = makeApp({ client: new FakePlacesClient(), config: { apiKey: 'AIza-mod-test' } });
});
afterEach(() => ctx.cleanup());

type U = Awaited<ReturnType<typeof onboardedAgent>>;
async function people(n: number) {
  const users: U[] = [];
  for (let i = 0; i < n; i++) {
    const u = await onboardedAgent(ctx);
    ctx.db.prepare('UPDATE profiles SET display_name = ? WHERE user_id = ?').run(`Person${'ABCDEFGH'[i]}`, u.me.user.id);
    users.push(u);
  }
  await users[0].agent.get('/api/feed').expect(200);
  await settle(ctx);
  const activity = (ctx.db.prepare('SELECT id FROM activities ORDER BY id LIMIT 1').get() as { id: number }).id;
  return { users, activity };
}
const rate = async (u: U, activity: number, rating: number) => {
  await u.agent.post(`/api/feed/${activity}/respond`).send({ action: 'like' }).expect(200);
  await u.agent.post(`/api/activities/${activity}/complete`).send({ rating }).expect(200);
};
const detail = async (u: U, activity: number) => (await u.agent.get(`/api/activities/${activity}`).expect(200)).body as ActivityDetail;
const report = (u: U, body: object) => u.agent.post('/api/reports').send(body);
const now = () => ctx.places.now();

describe('reporting', () => {
  it('needs sign-in', async () => {
    expect((await request(ctx.app).post('/api/reports').send({ userId: 1, reason: 'spam' })).status).toBe(401);
  });

  it('files a report that the operator can read, with the reporter kept private', async () => {
    const { users: [a, b] } = await people(2);
    const res = await report(a, { userId: b.me.user.id, reason: 'inappropriate-name', note: ' rude ' });
    expect(res.status).toBe(201);
    const [r] = listReports(ctx.db);
    expect(r).toMatchObject({ reason: 'inappropriate-name', note: 'rude', targetId: b.me.user.id, targetName: 'PersonB', reporterId: a.me.user.id, status: 'open' });
    // The reported person's own view of the app contains nothing about it.
    expect(JSON.stringify((await b.agent.get('/api/auth/me').expect(200)).body)).not.toMatch(/report/i);
  });

  it('is idempotent for the same open report, but different reasons are separate', async () => {
    const { users: [a, b] } = await people(2);
    expect((await report(a, { userId: b.me.user.id, reason: 'spam' })).status).toBe(201);
    expect((await report(a, { userId: b.me.user.id, reason: 'spam' })).status).toBe(200);
    expect((await report(a, { userId: b.me.user.id, reason: 'harassment' })).status).toBe(201);
    expect(listReports(ctx.db)).toHaveLength(2);
  });

  it('validates what is reported', async () => {
    const { users: [a, b], activity } = await people(2);
    expect((await report(a, { userId: a.me.user.id, reason: 'spam' })).status).toBe(400); // yourself
    expect((await report(a, { userId: 999999, reason: 'spam' })).status).toBe(404);
    expect((await report(a, { userId: b.me.user.id, reason: 'because' })).status).toBe(400);
    expect((await report(a, { userId: b.me.user.id, reason: 'spam', note: 'x'.repeat(501) })).status).toBe(400);
    expect((await report(a, { userId: b.me.user.id, reason: 'spam', extra: 1 })).status).toBe(400);
    expect((await report(a, { userId: b.me.user.id, reason: 'spam', activityId: activity })).status).toBe(404); // b has no visible review there
    await rate(b, activity, 4);
    expect((await report(a, { userId: b.me.user.id, reason: 'spam', activityId: activity })).status).toBe(201);
    await b.agent.patch(`/api/activities/${activity}/review`).send({ public: false }).expect(200);
    expect((await report(a, { userId: b.me.user.id, reason: 'harassment', activityId: activity })).status).toBe(404); // private now
    expect(listReports(ctx.db).every((r) => r.targetId === b.me.user.id)).toBe(true);
  });

  it('caps a reporter at 20 a day', async () => {
    const { users: [a] } = await people(1);
    const insert = ctx.db.prepare("INSERT INTO users (email, password_hash) VALUES (?, 'x')");
    for (let i = 0; i < 21; i++) {
      const id = Number(insert.run(`victim${i}@example.com`).lastInsertRowid);
      const res = await report(a, { userId: id, reason: 'spam' });
      expect(res.status, `report ${i + 1}`).toBe(i < 20 ? 201 : 429);
    }
  });

  it('can be resolved once', async () => {
    const { users: [a, b] } = await people(2);
    await report(a, { userId: b.me.user.id, reason: 'spam' });
    const id = listReports(ctx.db)[0].id;
    resolveReport(ctx.db, id, 'warned them', now());
    expect(listReports(ctx.db)).toEqual([]);
    expect(listReports(ctx.db, { includeResolved: true })[0].status).toBe('resolved');
    expect(() => resolveReport(ctx.db, id, '', now())).toThrow(ModerationError);
  });
});

describe('operator actions', () => {
  it('removing a picture deletes the file and the public link; renaming changes what others see', async () => {
    const { users: [a, b], activity } = await people(2);
    mkdirSync(join(ctx.uploadDir, 'avatars'), { recursive: true });
    const file = join(ctx.uploadDir, 'avatars', 'bad.png');
    writeFileSync(file, 'x');
    ctx.db.prepare('UPDATE profiles SET avatar_path = ? WHERE user_id = ?').run('bad.png', b.me.user.id);
    await rate(b, activity, 5);
    expect((await detail(a, activity)).reviews[0].user.avatarUrl).toBe('/uploads/avatars/bad.png');

    expect(await removePicture(ctx.db, b.me.user.id, ctx.uploadDir)).toBe(true);
    expect(existsSync(file)).toBe(false);
    expect((await detail(a, activity)).reviews[0].user.avatarUrl).toBeNull();
    expect(await removePicture(ctx.db, b.me.user.id, ctx.uploadDir)).toBe(false);

    renameUser(ctx.db, b.me.user.id, '  Friendly Name ');
    expect((await detail(a, activity)).reviews[0].user.displayName).toBe('Friendly Name');
    expect(() => renameUser(ctx.db, b.me.user.id, '   ')).toThrow(ModerationError);
    expect(() => renameUser(ctx.db, 999999, 'x')).toThrow(ModerationError);
  });

  it('hiding a review takes it out of the public views but not out of the owner’s account', async () => {
    const { users: [a, b], activity } = await people(2);
    await rate(b, activity, 1);
    expect((await detail(a, activity)).community.count).toBe(1);
    hideReview(ctx.db, b.me.user.id, activity);
    const d = await detail(a, activity);
    expect(d.community.count).toBe(0);
    expect(d.reviews).toEqual([]);
    expect((await detail(b, activity)).mine).toMatchObject({ rating: 1, public: false });
    expect(() => hideReview(ctx.db, b.me.user.id, 999999)).toThrow(ModerationError);
  });
});

describe('suspension', () => {
  async function eventWithTwoGoing() {
    const p = await people(3);
    await rate(p.users[1], p.activity, 5);
    const eventId = Number(
      ctx.db
        .prepare("INSERT INTO events (activity_id, title, starts_at, source, source_event_id, source_url) VALUES (?, 'Show', ?, 'manual', 'm1', 'https://example.com')")
        .run(p.activity, new Date(now().getTime() + 86_400_000).toISOString()).lastInsertRowid,
    );
    for (const u of [p.users[1], p.users[2]]) await u.agent.put(`/api/events/${eventId}/attendance`).expect(200);
    return { ...p, eventId };
  }

  it('signs the person out, blocks sign-in, and hides them from ratings, attendees and counts', async () => {
    const { users: [a, b, c], activity, eventId } = await eventWithTwoGoing();
    expect((await detail(a, activity)).community.count).toBe(1);
    expect(((await a.agent.get(`/api/events/${eventId}`)).body as EventView).attendeeCount).toBe(2);
    const card = async () => ((await a.agent.get('/api/feed')).body as Extract<FeedState, { status: 'ready' }>).card;
    void card;

    suspendUser(ctx.db, b.me.user.id, now());
    await b.agent.get('/api/auth/me').expect(401);
    const login = await request(ctx.app).post('/api/auth/login').send({ email: b.me.user.email, password: 'correct horse' });
    expect(login.status).toBe(403);

    const d = await detail(a, activity);
    expect(d.community).toEqual({ average: null, count: 0, wouldRepeatPercent: null });
    expect(d.reviews).toEqual([]);
    const ev = (await a.agent.get(`/api/events/${eventId}`)).body as EventView;
    expect(ev.attendeeCount).toBe(1);
    expect(ev.attendees.map((x) => x.id)).toEqual([c.me.user.id]);
    expect(d.events[0].attendeeCount).toBe(1);
    expect((await a.agent.get('/api/activities').expect(200)).status).toBe(200);
  });

  it('removes them from the Discover attendee bar too', async () => {
    const { users: [a, b], activity, eventId } = await eventWithTwoGoing();
    void eventId;
    // Put the event's activity in front of user a, then compare the bar before and after.
    let f = (await a.agent.get('/api/feed')).body as FeedState;
    for (let i = 0; i < 60 && f.status === 'ready' && f.card.activityId !== activity; i++) {
      await a.agent.post(`/api/feed/${f.card.activityId}/respond`).send({ action: 'pass' }).expect(200);
      f = (await a.agent.get('/api/feed')).body as FeedState;
    }
    if (f.status !== 'ready') throw new Error('feed ended');
    expect(f.card.attendance?.count).toBe(2);
    suspendUser(ctx.db, b.me.user.id, now());
    f = (await a.agent.get('/api/feed')).body as FeedState;
    expect(f.status === 'ready' && f.card.attendance?.count).toBe(1);
  });

  it('is reversible, and nothing of theirs is lost', async () => {
    const { users: [a, b], activity, eventId } = await eventWithTwoGoing();
    suspendUser(ctx.db, b.me.user.id, now());
    unsuspendUser(ctx.db, b.me.user.id);
    expect((await detail(a, activity)).community).toMatchObject({ count: 1, average: 5 }); // their rating and attendance are back at once
    await b.agent.get('/api/auth/me').expect(401); // but the old session stays gone
    const login = await request.agent(ctx.app).post('/api/auth/login').send({ email: b.me.user.email, password: 'correct horse' });
    expect(login.status).toBe(200);
    expect((await detail(a, activity)).community).toMatchObject({ count: 1, average: 5 });
    expect(((await a.agent.get(`/api/events/${eventId}`)).body as EventView).attendeeCount).toBe(2);
  });

  it('an unknown user is an error', () => {
    expect(() => suspendUser(ctx.db, 999999, now())).toThrow(ModerationError);
    expect(() => unsuspendUser(ctx.db, 999999)).toThrow(ModerationError);
  });
});
