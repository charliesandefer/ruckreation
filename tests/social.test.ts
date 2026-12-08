import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import { FakePlacesClient } from '../server/places/fake.ts';
import { rankForUser } from '../server/feed.ts';
import type { ActivityDetail, EventView, FeedState } from '../shared/constants.ts';
import { makeApp, onboardedAgent, settle, type TestContext } from './helpers.ts';

let ctx: TestContext;
beforeEach(() => {
  ctx = makeApp({ client: new FakePlacesClient(), config: { apiKey: 'AIza-social-test' } });
});
afterEach(() => ctx.cleanup());

type U = Awaited<ReturnType<typeof onboardedAgent>>;

/** Several users in the same area, with the area's data ready. */
async function people(n: number) {
  const users: U[] = [];
  for (let i = 0; i < n; i++) {
    const u = await onboardedAgent(ctx);
    ctx.db.prepare('UPDATE profiles SET display_name = ? WHERE user_id = ?').run(`Person${'ABCDEFGH'[i]}`, u.me.user.id);
    users.push(u);
  }
  await users[0].agent.get('/api/feed').expect(200);
  await settle(ctx);
  const areaId = (ctx.db.prepare('SELECT id FROM areas LIMIT 1').get() as { id: number }).id;
  const activity = (ctx.db.prepare('SELECT id FROM activities WHERE area_id = ? ORDER BY id LIMIT 1').get(areaId) as { id: number }).id;
  return { users, areaId, activity };
}
const nameOf = (u: U) => (ctx.db.prepare('SELECT display_name FROM profiles WHERE user_id = ?').get(u.me.user.id) as { display_name: string }).display_name;
const emailOf = (u: U) => (ctx.db.prepare('SELECT email FROM users WHERE id = ?').get(u.me.user.id) as { email: string }).email;

async function rate(u: U, activity: number, review: object) {
  await u.agent.post(`/api/feed/${activity}/respond`).send({ action: 'like' }).expect(200);
  await u.agent.post(`/api/activities/${activity}/complete`).send(review).expect(200);
}
const detail = async (u: U, activity: number) => (await u.agent.get(`/api/activities/${activity}`).expect(200)).body as ActivityDetail;
const review = (u: U, activity: number, body: object) => u.agent.patch(`/api/activities/${activity}/review`).send(body);

describe('public ratings', () => {
  it('requires sign-in', async () => {
    expect((await request(ctx.app).get('/api/activities/1')).status).toBe(401);
    expect((await request(ctx.app).get('/api/events/1')).status).toBe(401);
    expect((await request(ctx.app).put('/api/events/1/attendance')).status).toBe(401);
    expect((await request(ctx.app).delete('/api/events/1/attendance')).status).toBe(401);
  });

  it('ratings are public by default and make the community aggregate, separate from Google’s', async () => {
    const { users: [a, b, c], activity } = await people(3);
    await rate(b, activity, { rating: 5, wouldRepeat: true });
    await rate(c, activity, { rating: 3, wouldRepeat: false });
    const d = await detail(a, activity);
    expect(d.community).toEqual({ average: 4, count: 2, wouldRepeatPercent: 50 });
    expect(d.google).toMatchObject({ rating: expect.any(Number), reviewCount: expect.any(Number) }); // a different number from a different source
    expect(d.reviews.map((r) => [r.user.displayName, r.rating, r.wouldRepeat]).sort()).toEqual(
      [[nameOf(b), 5, true], [nameOf(c), 3, false]].sort(),
    );
    expect(d.mine).toBeNull(); // a hasn't saved it
  });

  it('a private rating is excluded from the aggregate and from what other users can see', async () => {
    const { users: [a, b, c], activity } = await people(3);
    await rate(b, activity, { rating: 5, wouldRepeat: true });
    await rate(c, activity, { rating: 1, wouldRepeat: false, public: false }); // private from the start
    let d = await detail(a, activity);
    expect(d.community).toEqual({ average: 5, count: 1, wouldRepeatPercent: 100 });
    expect(d.reviews.map((r) => r.user.id)).toEqual([b.me.user.id]);
    expect(JSON.stringify(d)).not.toContain(nameOf(c));

    // Flip b to private after the fact: it disappears too.
    await review(b, activity, { public: false }).expect(200);
    d = await detail(a, activity);
    expect(d.community).toEqual({ average: null, count: 0, wouldRepeatPercent: null });
    expect(d.reviews).toEqual([]);

    // ...and back again.
    await review(b, activity, { public: true }).expect(200);
    expect((await detail(a, activity)).community.count).toBe(1);
  });

  it('the owner still sees their own private review, and it is marked private', async () => {
    const { users: [b], activity } = await people(1);
    await rate(b, activity, { rating: 2, wouldRepeat: false, public: false });
    expect((await detail(b, activity)).mine).toEqual({ completed: true, rating: 2, wouldRepeat: false, public: false });
    const listed = (await b.agent.get('/api/activities').expect(200)).body.completed[0];
    expect(listed).toMatchObject({ rating: 2, reviewPublic: false });
  });

  it('reviews default to public, and the flag survives edits to the rating', async () => {
    const { users: [b], activity } = await people(1);
    await rate(b, activity, { rating: 4 });
    expect((await detail(b, activity)).mine?.public).toBe(true);
    await review(b, activity, { public: false }).expect(200);
    await review(b, activity, { rating: 5 }).expect(200);
    expect((await detail(b, activity)).mine).toMatchObject({ rating: 5, public: false });
  });

  it('the viewer’s own rating is never part of their view of the community', async () => {
    const { users: [a, b], activity } = await people(2);
    await rate(a, activity, { rating: 1 });
    await rate(b, activity, { rating: 5 });
    const d = await detail(a, activity);
    expect(d.community).toMatchObject({ average: 5, count: 1 });
    expect(d.reviews.map((r) => r.user.id)).toEqual([b.me.user.id]);
  });

  it('only counts finished, rated activities (saved, passed, and unrated ones do not)', async () => {
    const { users: [a, b, c, d4], activity } = await people(4);
    await b.agent.post(`/api/feed/${activity}/respond`).send({ action: 'like' }).expect(200); // saved only
    await c.agent.post(`/api/feed/${activity}/respond`).send({ action: 'pass' }).expect(200);
    await d4.agent.post(`/api/feed/${activity}/respond`).send({ action: 'done' }).expect(200); // done, never rated
    const d = await detail(a, activity);
    expect(d.community).toEqual({ average: null, count: 0, wouldRepeatPercent: null });
    expect(d.reviews).toEqual([]);
  });

  it('a would-try-again answer with no stars is shown, but is not a star rating', async () => {
    const { users: [a, b], activity } = await people(2);
    await rate(b, activity, { wouldRepeat: true });
    const d = await detail(a, activity);
    expect(d.community).toEqual({ average: null, count: 0, wouldRepeatPercent: 100 });
    expect(d.reviews[0]).toMatchObject({ rating: null, wouldRepeat: true });
  });

  it('makes a private review invisible to others but keeps it working for the owner’s own recommendations', async () => {
    const { users: [b], areaId, activity } = await people(1);
    await b.agent.post(`/api/feed/${activity}/respond`).send({ action: 'like' }).expect(200);
    const before = new Map(rankForUser(ctx.places, b.me.user.id, areaId).map((r) => [r.candidate.activityId, r.score]));
    await b.agent.post(`/api/activities/${activity}/complete`).send({ rating: 5, wouldRepeat: true, public: false }).expect(200);
    const afterPrivate = new Map(rankForUser(ctx.places, b.me.user.id, areaId).map((r) => [r.candidate.activityId, r.score]));
    await review(b, activity, { public: true }).expect(200);
    const afterPublic = new Map(rankForUser(ctx.places, b.me.user.id, areaId).map((r) => [r.candidate.activityId, r.score]));
    expect([...afterPrivate.entries()].some(([id, s]) => s > before.get(id)!)).toBe(true); // the rating did lift something
    expect([...afterPrivate]).toEqual([...afterPublic]); // visibility changes nothing about ranking
  });

  it('validates the flag', async () => {
    const { users: [b], activity } = await people(1);
    await rate(b, activity, { rating: 3 });
    await review(b, activity, { public: 'no' }).expect(400);
  });

  it('exposes only name and picture of other users, never email', async () => {
    const { users: [a, b], activity } = await people(2);
    ctx.db.prepare('UPDATE profiles SET avatar_path = ? WHERE user_id = ?').run('2-abc.png', b.me.user.id);
    await rate(b, activity, { rating: 4 });
    const text = JSON.stringify((await a.agent.get(`/api/activities/${activity}`).expect(200)).body);
    const r = (await detail(a, activity)).reviews[0];
    expect(Object.keys(r.user).sort()).toEqual(['avatarUrl', 'displayName', 'id']);
    expect(r.user.avatarUrl).toBe('/uploads/avatars/2-abc.png');
    expect(text).not.toContain(emailOf(b));
    expect(text).not.toContain(emailOf(a));
  });

  it('404s for an unknown activity and 400s for a bad id', async () => {
    const { users: [a] } = await people(1);
    await a.agent.get('/api/activities/999999').expect(404);
    await a.agent.get('/api/activities/abc').expect(400);
  });
});

describe('event attendance', () => {
  async function withEvent(n: number) {
    const p = await people(n);
    const insert = ctx.db.prepare("INSERT INTO events (activity_id, title, starts_at, source, source_event_id, source_url) VALUES (?, ?, ?, 'manual', ?, 'https://example.com/e')");
    const soon = new Date(ctx.places.now().getTime() + 5 * 86_400_000).toISOString();
    const eventId = Number(insert.run(p.activity, 'Trivia night', soon, 'e1').lastInsertRowid);
    return { ...p, eventId, insert };
  }
  const attend = (u: U, id: number) => u.agent.put(`/api/events/${id}/attendance`);
  const leave = (u: U, id: number) => u.agent.delete(`/api/events/${id}/attendance`);

  it('declare and un-declare update the count and the attendee list', async () => {
    const { users: [a, b], eventId } = await withEvent(2);
    expect(((await a.agent.get(`/api/events/${eventId}`).expect(200)).body as EventView)).toMatchObject({ attendeeCount: 0, attending: false, attendees: [] });

    let v = (await attend(a, eventId).expect(200)).body as EventView;
    expect(v).toMatchObject({ attendeeCount: 1, attending: true, title: 'Trivia night', past: false });
    expect(v.attendees.map((u) => u.displayName)).toEqual([nameOf(a)]);

    v = (await attend(b, eventId).expect(200)).body as EventView;
    expect(v.attendeeCount).toBe(2);
    expect(v.attendees[0].id).toBe(b.me.user.id); // the viewer is listed first
    expect((await a.agent.get(`/api/events/${eventId}`).expect(200)).body.attendees[0].id).toBe(a.me.user.id);

    v = (await leave(a, eventId).expect(200)).body as EventView;
    expect(v).toMatchObject({ attendeeCount: 1, attending: false });
    expect(v.attendees.map((u) => u.id)).toEqual([b.me.user.id]);
    v = (await leave(b, eventId).expect(200)).body as EventView;
    expect(v).toMatchObject({ attendeeCount: 0, attendees: [] });
  });

  it('is idempotent: declaring twice counts once, and leaving when not going is harmless', async () => {
    const { users: [a], eventId } = await withEvent(1);
    await attend(a, eventId).expect(200);
    expect(((await attend(a, eventId).expect(200)).body as EventView).attendeeCount).toBe(1);
    await leave(a, eventId).expect(200);
    expect(((await leave(a, eventId).expect(200)).body as EventView).attendeeCount).toBe(0);
  });

  it('each person only changes their own attendance', async () => {
    const { users: [a, b], eventId } = await withEvent(2);
    await attend(a, eventId).expect(200);
    await leave(b, eventId).expect(200); // b leaving does not remove a
    expect(((await b.agent.get(`/api/events/${eventId}`).expect(200)).body as EventView).attendeeCount).toBe(1);
  });

  it('shows only name and picture for attendees', async () => {
    const { users: [a, b], eventId } = await withEvent(2);
    ctx.db.prepare('UPDATE profiles SET avatar_path = ? WHERE user_id = ?').run('pic.png', a.me.user.id);
    await attend(a, eventId).expect(200);
    const res = (await b.agent.get(`/api/events/${eventId}`).expect(200)).body as EventView;
    expect(res.attendees).toEqual([{ id: a.me.user.id, displayName: nameOf(a), avatarUrl: '/uploads/avatars/pic.png' }]);
    expect(JSON.stringify(res)).not.toContain(emailOf(a));
  });

  it('can’t join a past event, but can always leave one; unknown events 404', async () => {
    const { users: [a], activity, insert, eventId } = await withEvent(1);
    const past = Number(insert.run(activity, 'Old', new Date(ctx.places.now().getTime() - 86_400_000).toISOString(), 'old', ).lastInsertRowid);
    await attend(a, past).expect(409);
    ctx.db.prepare("INSERT INTO event_attendance (event_id, user_id) VALUES (?, ?)").run(past, a.me.user.id);
    expect(((await leave(a, past).expect(200)).body as EventView)).toMatchObject({ attendeeCount: 0, past: true });
    await attend(a, 999999).expect(404);
    await a.agent.get('/api/events/999999').expect(404);
    await a.agent.get('/api/events/abc').expect(400);
    void eventId;
  });

  it('appears on the Activities tab and the activity page with the right count and "you are going" flag', async () => {
    const { users: [a, b], activity, eventId } = await withEvent(2);
    await attend(b, eventId).expect(200);
    await a.agent.post(`/api/feed/${activity}/respond`).send({ action: 'like' }).expect(200);
    expect((await a.agent.get('/api/activities').expect(200)).body.saved[0].events[0]).toMatchObject({ attendeeCount: 1, attending: false });
    await attend(a, eventId).expect(200);
    expect((await detail(a, activity)).events[0]).toMatchObject({ attendeeCount: 2, attending: true });
  });
});

describe('the attendee-count bar on Discover cards', () => {
  const card = async (u: U) => {
    const f = (await u.agent.get('/api/feed').expect(200)).body as FeedState;
    if (f.status !== 'ready') throw new Error(`feed is ${f.status}`);
    return f.card;
  };
  const addEvent = (activity: number, title: string, days: number) =>
    Number(
      ctx.db
        .prepare("INSERT INTO events (activity_id, title, starts_at, source, source_event_id, source_url) VALUES (?, ?, ?, 'manual', ?, 'https://example.com/e')")
        .run(activity, title, new Date(ctx.places.now().getTime() + days * 86_400_000).toISOString(), `${title}-${days}`).lastInsertRowid,
    );

  it('renders no bar with no event, no attendees, or a zero', async () => {
    const { users: [a, b] } = await people(2);
    expect((await card(b)).attendance).toBeNull(); // no event at all
    const shown = (await card(b)).activityId;
    const ev = addEvent(shown, 'Show', 4);
    expect((await card(b)).attendance).toBeNull(); // event, but nobody going: never "0 people"
    await a.agent.put(`/api/events/${ev}/attendance`).expect(200);
    await a.agent.delete(`/api/events/${ev}/attendance`).expect(200);
    expect((await card(b)).attendance).toBeNull(); // back to zero: gone again
  });

  it('shows the count of an upcoming event and follows declare and un-declare', async () => {
    const { users: [a, b, c] } = await people(3);
    const shown = (await card(c)).activityId;
    const ev = addEvent(shown, 'Show', 4);
    await a.agent.put(`/api/events/${ev}/attendance`).expect(200);
    expect((await card(c)).attendance).toMatchObject({ eventId: ev, eventTitle: 'Show', count: 1 });
    await b.agent.put(`/api/events/${ev}/attendance`).expect(200);
    expect((await card(c)).attendance?.count).toBe(2);
    await a.agent.delete(`/api/events/${ev}/attendance`).expect(200);
    expect((await card(c)).attendance?.count).toBe(1);
    await b.agent.delete(`/api/events/${ev}/attendance`).expect(200);
    expect((await card(c)).attendance).toBeNull();
  });

  it('uses the event with the most people going, and ignores past events', async () => {
    const { users: [a, b, c] } = await people(3);
    const shown = (await card(c)).activityId;
    const quiet = addEvent(shown, 'Quiet', 3);
    const busy = addEvent(shown, 'Busy', 10);
    const old = addEvent(shown, 'Old', -2);
    ctx.db.prepare('INSERT INTO event_attendance (event_id, user_id) VALUES (?, ?), (?, ?), (?, ?)').run(old, a.me.user.id, old, b.me.user.id, old, c.me.user.id);
    await a.agent.put(`/api/events/${quiet}/attendance`).expect(200);
    expect((await card(c)).attendance).toMatchObject({ eventTitle: 'Quiet', count: 1 }); // the past event with 3 doesn't count
    await a.agent.put(`/api/events/${busy}/attendance`).expect(200);
    await b.agent.put(`/api/events/${busy}/attendance`).expect(200);
    expect((await card(c)).attendance).toMatchObject({ eventTitle: 'Busy', count: 2 });
  });
});
