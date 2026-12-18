import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import { FakePlacesClient } from '../server/places/fake.ts';
import { rankForUser } from '../server/feed.ts';
import type { ActivitiesResponse, ActivityDetail, FeedState } from '../shared/constants.ts';
import { makeApp, onboardedAgent, settle, type TestContext } from './helpers.ts';

let ctx: TestContext;
beforeEach(() => {
  ctx = makeApp({ client: new FakePlacesClient(), config: { apiKey: 'AIza-activities-test' } });
});
afterEach(() => ctx.cleanup());

type Agent = Awaited<ReturnType<typeof onboardedAgent>>['agent'];

async function ready(agent: Agent) {
  await agent.get('/api/feed').expect(200);
  await settle(ctx);
  const f = (await agent.get('/api/feed').expect(200)).body as FeedState;
  if (f.status !== 'ready') throw new Error(`expected ready, got ${f.status}`);
  return f;
}
const respond = (a: Agent, id: number, action: string) => a.post(`/api/feed/${id}/respond`).send({ action });
const list = async (a: Agent) => (await a.get('/api/activities').expect(200)).body as ActivitiesResponse;
const complete = (a: Agent, id: number, body: object = {}) => a.post(`/api/activities/${id}/complete`).send(body);
const review = (a: Agent, id: number, body: object) => a.patch(`/api/activities/${id}/review`).send(body);
const row = (userId: number, activityId: number) =>
  ctx.db
    .prepare('SELECT completed, completed_at, rating, would_repeat FROM user_activity_responses WHERE user_id = ? AND activity_id = ?')
    .get(userId, activityId) as { completed: number; completed_at: string | null; rating: number | null; would_repeat: number | null };

describe('Activities tab', () => {
  it('requires sign-in', async () => {
    expect((await request(ctx.app).get('/api/activities')).status).toBe(401);
    expect((await request(ctx.app).post('/api/activities/1/complete').send({})).status).toBe(401);
    expect((await request(ctx.app).patch('/api/activities/1/review').send({ rating: 3 })).status).toBe(401);
  });

  it('lists liked activities as Saved, newest first, with real places and links', async () => {
    const { agent } = await onboardedAgent(ctx);
    const first = await ready(agent);
    await respond(agent, first.card.activityId, 'like').expect(200);
    const second = await ready(agent);
    await respond(agent, second.card.activityId, 'like').expect(200);
    const third = await ready(agent);
    await respond(agent, third.card.activityId, 'pass').expect(200); // passes never show up

    const { saved, completed } = await list(agent);
    expect(completed).toEqual([]);
    expect(saved.map((s) => s.activityId)).toEqual([second.card.activityId, first.card.activityId]);
    const item = saved[0];
    expect(item).toMatchObject({ name: expect.any(String), categories: expect.any(Array), rating: null, wouldRepeat: null, completedAt: null });
    expect(item).not.toHaveProperty('places'); // businesses are looked up live, on the detail page
    const { places } = (await agent.get(`/api/activities/${item.activityId}`).expect(200)).body as ActivityDetail;
    expect(places.length).toBeGreaterThan(0);
    expect(places.length).toBeLessThanOrEqual(3);
    for (const p of places) {
      expect(p.name).toBeTruthy();
      expect(p.link).toMatch(/^https?:\/\//);
      expect(p.mapsUrl).toContain('google.com/maps');
      expect(typeof p.distanceMiles).toBe('number');
    }
    const dists = places.map((p) => p.distanceMiles!);
    expect(dists).toEqual([...dists].sort((a, b) => a - b));
  });

  it('shows only the caller’s own activities', async () => {
    const a = await onboardedAgent(ctx);
    const b = await onboardedAgent(ctx);
    const f = await ready(a.agent);
    await respond(a.agent, f.card.activityId, 'like').expect(200);
    expect((await list(b.agent)).saved).toEqual([]);
    await complete(b.agent, f.card.activityId).expect(404); // b never saved it
  });

  it('never leaks the Places key or Google URLs other than Maps links', async () => {
    const { agent } = await onboardedAgent(ctx);
    const f = await ready(agent);
    await respond(agent, f.card.activityId, 'like').expect(200);
    const text = JSON.stringify(await list(agent));
    expect(text).not.toContain('AIza-activities-test');
    expect(text).not.toMatch(/googleapis|photo_name/);
  });
});

describe('completing and rating', () => {
  it('Mark complete moves Saved -> Completed, with a review in one call', async () => {
    const { agent, me } = await onboardedAgent(ctx);
    const f = await ready(agent);
    const id = f.card.activityId;
    await respond(agent, id, 'like').expect(200);
    const res = await complete(agent, id, { rating: 4, wouldRepeat: true }).expect(200);
    expect(res.body.saved).toEqual([]);
    expect(res.body.completed).toHaveLength(1);
    expect(res.body.completed[0]).toMatchObject({ activityId: id, rating: 4, wouldRepeat: true, completedAt: expect.any(String) });
    expect(row(me.user.id, id)).toMatchObject({ completed: 1, rating: 4, would_repeat: 1 });
  });

  it('can be completed with no review (skip), then rated later', async () => {
    const { agent } = await onboardedAgent(ctx);
    const id = (await ready(agent)).card.activityId;
    await respond(agent, id, 'like').expect(200);
    const done = (await complete(agent, id).expect(200)).body as ActivitiesResponse;
    expect(done.completed[0]).toMatchObject({ rating: null, wouldRepeat: null });
    const after = (await review(agent, id, { rating: 2 }).expect(200)).body as ActivitiesResponse;
    expect(after.completed[0]).toMatchObject({ rating: 2, wouldRepeat: null });
    const again = (await review(agent, id, { wouldRepeat: false }).expect(200)).body as ActivitiesResponse;
    expect(again.completed[0]).toMatchObject({ rating: 2, wouldRepeat: false }); // partial updates keep the other field
  });

  it('rating and would-try-again can both be edited afterwards', async () => {
    const { agent, me } = await onboardedAgent(ctx);
    const id = (await ready(agent)).card.activityId;
    await respond(agent, id, 'like').expect(200);
    await complete(agent, id, { rating: 5, wouldRepeat: true }).expect(200);
    await review(agent, id, { rating: 1, wouldRepeat: false }).expect(200);
    expect(row(me.user.id, id)).toMatchObject({ rating: 1, would_repeat: 0 });
  });

  it('Discover’s "already done" lands in Completed unrated, ready to be rated', async () => {
    const { agent } = await onboardedAgent(ctx);
    const id = (await ready(agent)).card.activityId;
    await respond(agent, id, 'done').expect(200);
    const { saved, completed } = await list(agent);
    expect(saved).toEqual([]);
    expect(completed[0]).toMatchObject({ activityId: id, rating: null, wouldRepeat: null, completedAt: expect.any(String) });
    const after = (await review(agent, id, { rating: 5, wouldRepeat: true }).expect(200)).body as ActivitiesResponse;
    expect(after.completed[0]).toMatchObject({ rating: 5, wouldRepeat: true });
  });

  it('completing twice is harmless and keeps the original completion time', async () => {
    const { agent, me } = await onboardedAgent(ctx);
    const id = (await ready(agent)).card.activityId;
    await respond(agent, id, 'like').expect(200);
    await complete(agent, id, { rating: 3 }).expect(200);
    const t = row(me.user.id, id).completed_at;
    await complete(agent, id, { rating: 4 }).expect(200);
    expect(row(me.user.id, id)).toMatchObject({ completed_at: t, rating: 4 });
  });

  it('rejects bad input', async () => {
    const { agent } = await onboardedAgent(ctx);
    const id = (await ready(agent)).card.activityId;
    await respond(agent, id, 'like').expect(200);
    for (const body of [{ rating: 0 }, { rating: 6 }, { rating: 3.5 }, { rating: '5' }, { wouldRepeat: 'yes' }, { rating: 3, extra: 1 }]) {
      expect((await complete(agent, id, body)).status, JSON.stringify(body)).toBe(400);
      expect((await review(agent, id, body)).status, JSON.stringify(body)).toBe(400);
    }
    await complete(agent, id).expect(200);
    expect((await review(agent, id, {})).status).toBe(400); // nothing to update
    expect((await agent.post('/api/activities/abc/complete').send({})).status).toBe(400);
  });

  it('refuses reviews before completion, completing a pass, and unknown activities', async () => {
    const { agent } = await onboardedAgent(ctx);
    const f = await ready(agent);
    await respond(agent, f.card.activityId, 'like').expect(200);
    await review(agent, f.card.activityId, { rating: 5 }).expect(409); // saved but not done
    const g = await ready(agent);
    await respond(agent, g.card.activityId, 'pass').expect(200);
    await complete(agent, g.card.activityId).expect(409);
    await complete(agent, 999999).expect(404);
    await review(agent, 999999, { rating: 5 }).expect(404);
  });
});

describe('events', () => {
  it('shows upcoming events with a source link and an attendee count, hides past ones', async () => {
    const { agent, me } = await onboardedAgent(ctx);
    const id = (await ready(agent)).card.activityId;
    await respond(agent, id, 'like').expect(200);
    const now = ctx.places.now();
    const iso = (days: number) => new Date(now.getTime() + days * 86400000).toISOString();
    const ins = ctx.db.prepare('INSERT INTO events (activity_id, title, starts_at, source, source_event_id, source_url) VALUES (?, ?, ?, ?, ?, ?)');
    ins.run(id, 'Past show', iso(-3), 'test', 'e0', 'https://example.com/e0');
    const upcoming = Number(ins.run(id, 'Trivia night', iso(5), 'test', 'e1', 'https://example.com/e1').lastInsertRowid);
    ctx.db.prepare("INSERT INTO event_attendance (event_id, user_id, status) VALUES (?, ?, 'going')").run(upcoming, me.user.id);
    const item = (await list(agent)).saved[0];
    expect(item.events).toHaveLength(1);
    expect(item.events[0]).toMatchObject({ title: 'Trivia night', sourceUrl: 'https://example.com/e1', attendeeCount: 1 });
  });

  it('an activity with no events has an empty list', async () => {
    const { agent } = await onboardedAgent(ctx);
    const id = (await ready(agent)).card.activityId;
    await respond(agent, id, 'like').expect(200);
    expect((await list(agent)).saved[0].events).toEqual([]);
  });
});

describe('ratings change the user’s Discover ranking', () => {
  /** Rank of everything the user hasn't answered, as activityId -> score. */
  async function setup() {
    const u = await onboardedAgent(ctx);
    const f = await ready(u.agent);
    const areaId = (ctx.db.prepare('SELECT id FROM areas LIMIT 1').get() as { id: number }).id;
    const scores = () => new Map(rankForUser(ctx.places, u.me.user.id, areaId).map((r) => [r.candidate.activityId, r.score]));
    const cats = (activityId: number) =>
      (ctx.db
        .prepare('SELECT c.category_slug AS s FROM activities a JOIN activity_template_categories c ON c.template_id = a.template_id WHERE a.id = ?')
        .all(activityId) as { s: string }[]).map((x) => x.s);
    return { ...u, f, areaId, scores, cats };
  }

  async function rated(rating: number, wouldRepeat: boolean) {
    const s = await setup();
    const id = s.f.card.activityId;
    const before = s.scores();
    await respond(s.agent, id, 'like').expect(200);
    const afterLike = s.scores();
    await complete(s.agent, id, { rating, wouldRepeat }).expect(200);
    return { ...s, id, before, afterLike, after: s.scores() };
  }

  it('5 stars + "would try again" lifts same-category activities and leaves unrelated ones alone', async () => {
    const r = await rated(5, true);
    const mine = new Set(r.cats(r.id));
    let lifted = 0;
    for (const [id, score] of r.after) {
      const shares = r.cats(id).some((c) => mine.has(c));
      if (shares) {
        expect(score, `activity ${id} shares a category`).toBeGreaterThan(r.afterLike.get(id)!);
        lifted++;
      } else {
        expect(score, `activity ${id} is unrelated`).toBeCloseTo(r.afterLike.get(id)!, 10);
      }
    }
    expect(lifted).toBeGreaterThan(0);
  });

  it('1 star + "no" pushes same-category activities down', async () => {
    const r = await rated(1, false);
    const mine = new Set(r.cats(r.id));
    let dropped = 0;
    for (const [id, score] of r.after) {
      if (r.cats(id).some((c) => mine.has(c))) {
        expect(score).toBeLessThan(r.before.get(id)!);
        dropped++;
      }
    }
    expect(dropped).toBeGreaterThan(0);
  });

  it('a high rating beats a plain like, and editing the rating reverses the effect', async () => {
    const r = await rated(5, true);
    const mine = new Set(r.cats(r.id));
    const sibling = [...r.after.keys()].find((id) => r.cats(id).some((c) => mine.has(c)))!;
    const high = r.after.get(sibling)!;
    expect(high).toBeGreaterThan(r.afterLike.get(sibling)!);
    await review(r.agent, r.id, { rating: 1, wouldRepeat: false }).expect(200);
    const low = r.scores().get(sibling)!;
    expect(low).toBeLessThan(r.before.get(sibling)!);
    expect(low).toBeLessThan(high);
  });

  it('"no" on a 3-star review still lowers the category (the answer matters on its own)', async () => {
    const r = await rated(3, false);
    const mine = new Set(r.cats(r.id));
    const sibling = [...r.after.keys()].find((id) => r.cats(id).some((c) => mine.has(c)))!;
    expect(r.after.get(sibling)!).toBeLessThan(r.afterLike.get(sibling)!);
  });

  it('can change what the user actually sees first', async () => {
    const r = await rated(1, false);
    // After hating one activity, nothing sharing its categories should outrank the best unrelated item
    // unless it already led by a wide margin; at minimum the order must differ from the pre-review order for siblings.
    const mine = new Set(r.cats(r.id));
    const order = (m: Map<number, number>) => [...m.entries()].sort((a, b) => b[1] - a[1]).map(([id]) => id);
    const afterOrder = order(r.after);
    const beforeOrder = order(r.afterLike);
    expect(afterOrder).not.toEqual(beforeOrder);
    const firstSibling = (o: number[]) => o.findIndex((id) => r.cats(id).some((c) => mine.has(c)));
    expect(firstSibling(afterOrder)).toBeGreaterThanOrEqual(firstSibling(beforeOrder));
  });

  it('a review never leaks into another user’s ranking', async () => {
    const a = await rated(1, false);
    const b = await onboardedAgent(ctx);
    await b.agent.get('/api/feed').expect(200);
    const bScores = new Map(rankForUser(ctx.places, b.me.user.id, a.areaId).map((x) => [x.candidate.activityId, x.score]));
    const mine = new Set(a.cats(a.id));
    const sib = [...bScores.keys()].find((id) => a.cats(id).some((c) => mine.has(c)));
    if (sib) expect(bScores.get(sib)!).toBeCloseTo(a.before.get(sib)!, 10);
  });
});
