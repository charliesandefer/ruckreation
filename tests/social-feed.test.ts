import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import { FakePlacesClient } from '../server/places/fake.ts';
import { removeComment, ModerationError, listReports, suspendUser } from '../server/moderation.ts';
import type { ActivitiesResponse, ActivityDetail, FeedState, SocialFeedResponse } from '../shared/constants.ts';
import { MAX_COMMENT_LENGTH } from '../shared/constants.ts';
import { makeApp, onboardedAgent, settle, type TestContext } from './helpers.ts';

let ctx: TestContext;
beforeEach(() => {
  ctx = makeApp({ client: new FakePlacesClient(), config: { apiKey: 'AIza-social-feed-test' } });
});
afterEach(() => ctx.cleanup());

type U = Awaited<ReturnType<typeof onboardedAgent>>;

async function readyFeed(u: U): Promise<FeedState> {
  await u.agent.get('/api/feed').expect(200);
  await settle(ctx);
  return (await u.agent.get('/api/feed').expect(200)).body as FeedState;
}
async function person(name: string, city?: { city: string; state: string }) {
  const u = await onboardedAgent(ctx, { city });
  ctx.db.prepare('UPDATE profiles SET display_name = ? WHERE user_id = ?').run(name, u.me.user.id);
  await readyFeed(u);
  return u;
}
/** The activity ids in the area the user is currently in. */
function activitiesNear(u: U, n = 3): number[] {
  const loc = ctx.db.prepare('SELECT city_name, city_state FROM profiles WHERE user_id = ?').get(u.me.user.id) as { city_name: string; city_state: string };
  const key = `${loc.city_name}-${loc.city_state}`.toLowerCase().replace(/[^a-z0-9]+/g, '-');
  return (ctx.db.prepare('SELECT x.id FROM activities x JOIN areas a ON a.id = x.area_id WHERE a.key = ? AND x.active = 1 ORDER BY x.id LIMIT ?').all(key, n) as { id: number }[]).map((r) => r.id);
}
async function post(u: U, activity: number, review: object) {
  await u.agent.post(`/api/feed/${activity}/respond`).send({ action: 'like' }).expect(200);
  await u.agent.post(`/api/activities/${activity}/complete`).send(review).expect(200);
}
const social = async (u: U, qs = '') => (await u.agent.get(`/api/social${qs}`).expect(200)).body as SocialFeedResponse;
const setAt = (userId: number, activity: number, iso: string) =>
  ctx.db.prepare('UPDATE user_activity_responses SET reviewed_at = ? WHERE user_id = ? AND activity_id = ?').run(iso, userId, activity);

describe('comments', () => {
  it('are saved with a review, trimmed, shown to others, and can be edited or removed', async () => {
    const a = await person('Ann');
    const b = await person('Bea');
    const [act] = activitiesNear(a);
    await post(a, act!, { rating: 5, comment: '  Loved the sunset.  ' });
    const seen = (await b.agent.get(`/api/activities/${act}`).expect(200)).body as ActivityDetail;
    expect(seen.reviews[0]!.comment).toBe('Loved the sunset.');
    await a.agent.patch(`/api/activities/${act}/review`).send({ comment: 'Bring bug spray.' }).expect(200);
    expect(((await b.agent.get(`/api/activities/${act}`)).body as ActivityDetail).reviews[0]!.comment).toBe('Bring bug spray.');
    await a.agent.patch(`/api/activities/${act}/review`).send({ comment: '   ' }).expect(200);
    expect(((await b.agent.get(`/api/activities/${act}`)).body as ActivityDetail).reviews[0]!.comment).toBeNull();
    expect(((await a.agent.get(`/api/activities/${act}`)).body as ActivityDetail).mine!.rating).toBe(5); // stars untouched
  });

  it('can be the only thing in a review, and are limited in length', async () => {
    const a = await person('Ann');
    const [x, y] = activitiesNear(a);
    await post(a, x!, { comment: 'Just a note.' });
    expect((await social(a)).posts.map((p) => p.comment)).toEqual(['Just a note.']);
    await a.agent.post(`/api/feed/${y}/respond`).send({ action: 'like' }).expect(200);
    const tooLong = 'x'.repeat(MAX_COMMENT_LENGTH + 1);
    expect((await a.agent.post(`/api/activities/${y}/complete`).send({ comment: tooLong })).status).toBe(400);
    expect((await a.agent.post(`/api/activities/${y}/complete`).send({ comment: 'x'.repeat(MAX_COMMENT_LENGTH) })).status).toBe(200);
  });

  it('stay private with a private review, and are only on completed activities', async () => {
    const a = await person('Ann');
    const b = await person('Bea');
    const [x, y] = activitiesNear(a);
    await post(a, x!, { rating: 4, comment: 'secret', public: false });
    expect((await social(b)).posts).toEqual([]);
    expect(((await b.agent.get(`/api/activities/${x}`)).body as ActivityDetail).reviews).toEqual([]);
    await a.agent.post(`/api/feed/${y}/respond`).send({ action: 'like' }).expect(200);
    expect((await a.agent.patch(`/api/activities/${y}/review`).send({ comment: 'not done yet' })).status).toBe(409);
  });

  it('can be removed by the operator without touching the stars', async () => {
    const a = await person('Ann');
    const [x] = activitiesNear(a);
    await post(a, x!, { rating: 3, comment: 'rude words' });
    removeComment(ctx.db, a.me.user.id, x!);
    const p = (await social(a)).posts[0]!;
    expect(p.comment).toBeNull();
    expect(p.rating).toBe(3);
    expect(() => removeComment(ctx.db, a.me.user.id, x!)).toThrow(ModerationError);
  });

  it('show up in a report so the operator can judge it', async () => {
    const a = await person('Ann');
    const b = await person('Bea');
    const [x] = activitiesNear(a);
    await post(a, x!, { rating: 1, comment: 'buy my stuff' });
    await b.agent.post('/api/reports').send({ userId: a.me.user.id, reason: 'spam', activityId: x }).expect(201);
    expect(listReports(ctx.db)[0]!.reviewComment).toBe('buy my stuff');
  });
});

describe('Social feed', () => {
  it('requires sign-in', async () => {
    expect((await request(ctx.app).get('/api/social')).status).toBe(401);
  });

  it('shows public reviews from everyone with the city, newest first, marking your own', async () => {
    const a = await person('Ann');
    const b = await person('Bea');
    const [x, y, z] = activitiesNear(a);
    await post(a, x!, { rating: 5, wouldRepeat: true, comment: 'Great' });
    await post(b, y!, { rating: 2 });
    await post(b, z!, { wouldRepeat: false });
    setAt(a.me.user.id, x!, '2026-12-01T10:00:00.000Z');
    setAt(b.me.user.id, y!, '2026-12-03T10:00:00.000Z');
    setAt(b.me.user.id, z!, '2026-12-02T10:00:00.000Z');
    const f = await social(a);
    expect(f.posts.map((p) => [p.user.displayName, p.activityId])).toEqual([['Bea', y], ['Bea', z], ['Ann', x]]);
    expect(f.posts.map((p) => p.mine)).toEqual([false, false, true]);
    expect(f.posts[2]).toMatchObject({ rating: 5, wouldRepeat: true, comment: 'Great', city: { key: 'austin-tx', name: 'Austin', state: 'TX' } });
    expect(f.posts[0]!.photoUrl).toMatch(/^\/activity-photos\/[a-z0-9-]+\.jpg$/);
    expect(f.currentCity).toEqual({ key: 'austin-tx', name: 'Austin', state: 'TX' });
    expect(f.nextCursor).toBeNull();
  });

  it('leaves out private reviews, reviews with nothing in them, saved-only activities, and suspended people', async () => {
    const a = await person('Ann');
    const b = await person('Bea');
    const c = await person('Cy');
    const [w, x, y, z] = activitiesNear(a, 4);
    await post(b, w!, { rating: 4, public: false });
    await post(b, x!, {}); // finished with no stars, answer or comment
    await b.agent.post(`/api/feed/${y}/respond`).send({ action: 'like' }).expect(200); // only saved
    await post(c, z!, { rating: 3 });
    expect((await social(a)).posts.map((p) => p.user.displayName)).toEqual(['Cy']);
    suspendUser(ctx.db, c.me.user.id, new Date());
    expect((await social(a)).posts).toEqual([]);
  });

  it('exposes only name and picture of other people', async () => {
    const a = await person('Ann');
    const b = await person('Bea');
    const [x] = activitiesNear(a);
    await post(b, x!, { rating: 4 });
    const body = JSON.stringify(await social(a));
    expect(body).not.toContain('@example.com');
    expect(body).not.toMatch(/latitude|longitude|email/i);
  });

  it('pages without repeats or gaps, even when new posts arrive between pages', async () => {
    const a = await person('Ann');
    const acts = activitiesNear(a, 44);
    expect(acts.length).toBeGreaterThan(25);
    const people = [a, await person('Bea')];
    let t = Date.parse('2026-12-01T00:00:00Z');
    for (const [i, act] of acts.entries()) {
      const u = people[i % 2]!;
      await post(u, act, { rating: 1 + (i % 5) });
      setAt(u.me.user.id, act, new Date(t + i * 60_000).toISOString());
    }
    const first = await social(a);
    expect(first.posts).toHaveLength(20);
    expect(first.nextCursor).not.toBeNull();
    // A newer post arrives while the viewer is reading page one.
    const newer = (await person('Cy'));
    await post(newer, acts[0]!, { rating: 5 });
    const all = [...first.posts];
    let next = first.nextCursor;
    while (next) {
      const page = await social(a, `?before=${encodeURIComponent(next)}`);
      all.push(...page.posts);
      next = page.nextCursor;
    }
    const ids = all.map((p) => `${p.user.id}-${p.activityId}`);
    expect(new Set(ids).size).toBe(ids.length); // no repeats
    expect(ids).toHaveLength(acts.length); // no gaps (the newer post is not part of this walk)
    expect(all.map((p) => p.at)).toEqual(all.map((p) => p.at).sort().reverse());
  });

  it('rejects a bad cursor and a bad scope', async () => {
    const a = await person('Ann');
    expect((await a.agent.get('/api/social?before=nonsense')).status).toBe(400);
    expect((await a.agent.get('/api/social?scope=galaxy')).status).toBe(400);
  });

  it('can be limited to the viewer’s current city, which follows their location', async () => {
    const a = await person('Ann');
    const b = await person('Bea', { city: 'Dallas', state: 'TX' });
    const [x] = activitiesNear(a);
    const [d] = activitiesNear(b);
    await post(a, x!, { rating: 4 });
    await post(b, d!, { rating: 5 });
    expect((await social(a)).posts.map((p) => p.city.key).sort()).toEqual(['austin-tx', 'dallas-tx']);
    expect((await social(a, '?scope=city')).posts.map((p) => p.city.key)).toEqual(['austin-tx']);
    expect((await social(b, '?scope=city')).posts.map((p) => p.city.key)).toEqual(['dallas-tx']);
    // Ann moves to Dallas: her "my city" view follows her.
    await a.agent.put('/api/profile/location').send({ mode: 'city', city: 'Dallas', state: 'TX' }).expect(200);
    expect((await social(a, '?scope=city')).posts.map((p) => p.city.key)).toEqual(['dallas-tx']);
  });
});

describe('cities on the Activities tab', () => {
  const list = async (u: U) => (await u.agent.get('/api/activities').expect(200)).body as ActivitiesResponse;

  it('tags every activity with its city and lists the cities with counts, current first', async () => {
    const a = await person('Ann');
    const [x, y] = activitiesNear(a);
    await post(a, x!, { rating: 4 });
    await a.agent.post(`/api/feed/${y}/respond`).send({ action: 'like' }).expect(200);
    // Move to Dallas and save something there.
    await a.agent.put('/api/profile/location').send({ mode: 'city', city: 'Dallas', state: 'TX' }).expect(200);
    await readyFeed(a);
    const dallas = (ctx.db.prepare("SELECT x.id FROM activities x JOIN areas ar ON ar.id = x.area_id WHERE ar.key = 'dallas-tx' ORDER BY x.id LIMIT 1").get() as { id: number }).id;
    await a.agent.post(`/api/feed/${dallas}/respond`).send({ action: 'like' }).expect(200);

    const r = await list(a);
    expect(r.cities).toEqual([
      { key: 'dallas-tx', name: 'Dallas', state: 'TX', saved: 1, completed: 0, current: true },
      { key: 'austin-tx', name: 'Austin', state: 'TX', saved: 1, completed: 1, current: false },
    ]);
    expect(r.saved.map((i) => i.city.key).sort()).toEqual(['austin-tx', 'dallas-tx']);
    expect(r.completed.map((i) => i.city.key)).toEqual(['austin-tx']);
  });

  it('lists the current city even before any activity is saved there', async () => {
    const a = await person('Ann');
    const r = await list(a);
    expect(r.cities).toEqual([{ key: 'austin-tx', name: 'Austin', state: 'TX', saved: 0, completed: 0, current: true }]);
  });

  it('puts the city on the activity page too', async () => {
    const a = await person('Ann');
    const [x] = activitiesNear(a);
    const d = (await a.agent.get(`/api/activities/${x}`).expect(200)).body as ActivityDetail;
    expect(d.city).toEqual({ key: 'austin-tx', name: 'Austin', state: 'TX' });
  });
});
