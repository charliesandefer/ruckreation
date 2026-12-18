import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import { FakePlacesClient } from '../server/places/fake.ts';
import type { PlaceDetails, SearchRequest } from '../server/places/types.ts';
import type { FeedState } from '../shared/constants.ts';
import { makeApp, onboardedAgent, settle, signedInAgent, type TestContext } from './helpers.ts';

const SECRET = 'AIza-feed-test-secret-key';

class CountingFake extends FakePlacesClient {
  searches = 0;
  lookups: string[] = [];
  override async searchText(req: SearchRequest) {
    this.searches++;
    return super.searchText(req);
  }
  override async getDetails(id: string, opts: { ratings: boolean }): Promise<PlaceDetails | null> {
    this.lookups.push(id);
    return super.getDetails(id, opts);
  }
}

let ctx: TestContext;
let fake: CountingFake;
beforeEach(() => {
  fake = new CountingFake();
  ctx = makeApp({ client: fake, config: { apiKey: SECRET } });
});
afterEach(() => ctx.cleanup());

type Agent = Awaited<ReturnType<typeof onboardedAgent>>['agent'];

async function feed(agent: Agent): Promise<FeedState> {
  return (await agent.get('/api/feed').expect(200)).body;
}
/** Open the feed the first time and wait for the area's data to be fetched. */
async function readyFeed(agent: Agent): Promise<Extract<FeedState, { status: 'ready' }>> {
  expect((await feed(agent)).status).toBe('preparing');
  await settle(ctx);
  const f = await feed(agent);
  if (f.status !== 'ready') throw new Error(`expected ready, got ${JSON.stringify(f)}`);
  return f;
}
const respond = (agent: Agent, id: number, action: string) => agent.post(`/api/feed/${id}/respond`).send({ action });

describe('feed basics', () => {
  it('requires a signed-in user', async () => {
    expect((await request(ctx.app).get('/api/feed')).status).toBe(401);
    expect((await request(ctx.app).post('/api/feed/1/respond').send({ action: 'like' })).status).toBe(401);
  });

  it('first visit prepares the area, then serves exactly one ranked card', async () => {
    const { agent } = await onboardedAgent(ctx);
    const f = await readyFeed(agent);
    expect(f.area).toBe('Austin, TX');
    expect(f.remaining).toBeGreaterThan(10);
    expect(Object.keys(f)).toEqual(['status', 'card', 'remaining', 'area']); // one card, not a list
    expect(f.card).toMatchObject({
      activityId: expect.any(Number),
      name: expect.any(String),
      distanceMiles: expect.any(Number),
      place: { name: expect.any(String), rating: expect.any(Number), reviewCount: expect.any(Number) },
    });
    expect(f.card.photoUrl).toMatch(/^\/activity-photos\/[a-z0-9-]+\.jpg$/); // our own stock photo, never Google's
    expect(f.card.priceLevel).toBeGreaterThanOrEqual(1);
    expect(f.card.priceLevel).toBeLessThanOrEqual(4);
    expect(f.card.distanceMiles).toBeLessThan(26); // inside the default 40 km
    expect(f.card.categories.length).toBeGreaterThan(0);
  });

  it('describes each card in about two sentences: the activity, then the business', async () => {
    const { agent } = await onboardedAgent(ctx);
    const { card } = await readyFeed(agent);
    const sentences = card.description.split(/(?<=[.!?])\s+/);
    expect(sentences).toHaveLength(2);
    expect(card.description).toContain(card.place!.name);
    expect(card.description).toMatch(/rated \d\.\d★ on Google from [\d,]+ reviews/);
  });

  it('serves the same card until the user acts on it (stable order)', async () => {
    const { agent } = await onboardedAgent(ctx);
    const a = await readyFeed(agent);
    const b = await feed(agent);
    expect(b.status === 'ready' && b.card.activityId).toBe(a.card.activityId);
  });

  it('reports "unavailable" instead of failing when no Places provider is configured', async () => {
    const bare = makeApp({ client: null });
    const { agent } = await onboardedAgent(bare);
    expect((await agent.get('/api/feed')).body).toEqual({ status: 'unavailable', reason: 'no-provider', area: 'Austin, TX' });
    bare.cleanup();
  });

  it('never leaks the API key or Google place ids to the browser', async () => {
    const { agent } = await onboardedAgent(ctx);
    const f = await readyFeed(agent);
    const ids = (ctx.db.prepare('SELECT google_place_id FROM places').all() as { google_place_id: string }[]).map((r) => r.google_place_id);
    for (const b of [JSON.stringify(f), JSON.stringify(await feed(agent))]) {
      expect(b).not.toContain(SECRET);
      expect(b).not.toMatch(/googleapis|places\/[^"]*photos/i);
      for (const id of ids.slice(0, 50)) expect(b).not.toContain(id);
    }
  });
});

describe('responding to cards', () => {
  it('like records a like, removes the card, and returns the next one', async () => {
    const { agent, me } = await onboardedAgent(ctx);
    const first = await readyFeed(agent);
    const res = await respond(agent, first.card.activityId, 'like').expect(200);
    expect(res.body.status).toBe('ready');
    expect(res.body.card.activityId).not.toBe(first.card.activityId);
    expect(res.body.remaining).toBe(first.remaining - 1);
    expect(ctx.db.prepare('SELECT response, completed FROM user_activity_responses WHERE user_id = ? AND activity_id = ?').get(me.user.id, first.card.activityId)).toEqual({
      response: 'liked',
      completed: 0,
    });
  });

  it('pass records a pass and removes the card', async () => {
    const { agent, me } = await onboardedAgent(ctx);
    const first = await readyFeed(agent);
    const res = await respond(agent, first.card.activityId, 'pass').expect(200);
    expect(res.body.card.activityId).not.toBe(first.card.activityId);
    expect(ctx.db.prepare('SELECT response, completed FROM user_activity_responses WHERE user_id = ?').get(me.user.id)).toEqual({ response: 'passed', completed: 0 });
  });

  it('"already done" records liked AND completed in one step', async () => {
    const { agent, me } = await onboardedAgent(ctx);
    const first = await readyFeed(agent);
    await respond(agent, first.card.activityId, 'done').expect(200);
    expect(ctx.db.prepare('SELECT response, completed, template_id FROM user_activity_responses WHERE user_id = ?').get(me.user.id)).toMatchObject({
      response: 'liked',
      completed: 1,
      template_id: expect.any(String),
    });
    const next = await feed(agent);
    expect(next.status === 'ready' && next.card.activityId).not.toBe(first.card.activityId);
  });

  it('a pass leaves the other users’ feeds alone', async () => {
    const a = await onboardedAgent(ctx);
    const b = await onboardedAgent(ctx);
    const fa = await readyFeed(a.agent);
    await respond(a.agent, fa.card.activityId, 'pass').expect(200);
    const fb = await feed(b.agent);
    expect(fb.status === 'ready' && fb.remaining).toBe(fa.remaining); // b still has everything
  });

  it('never resurfaces anything liked, passed or done: walks the whole feed to the empty state', async () => {
    const { agent, me } = await onboardedAgent(ctx);
    let f: FeedState = await readyFeed(agent);
    const total = f.status === 'ready' ? f.remaining : 0;
    const seen = new Set<number>();
    const actions = ['like', 'pass', 'done'];
    while (f.status === 'ready') {
      expect(seen.has(f.card.activityId)).toBe(false);
      seen.add(f.card.activityId);
      expect(f.remaining).toBe(total - seen.size + 1);
      f = (await respond(agent, f.card.activityId, actions[seen.size % 3]).expect(200)).body;
    }
    expect(seen.size).toBe(total);
    expect(f).toEqual({ status: 'empty', area: 'Austin, TX' });
    expect(await feed(agent)).toEqual({ status: 'empty', area: 'Austin, TX' }); // still empty on a fresh request
    expect((ctx.db.prepare('SELECT COUNT(*) AS n FROM user_activity_responses WHERE user_id = ?').get(me.user.id) as { n: number }).n).toBe(total);
  });

  it('keeps the first answer if the same card is answered twice (double tap)', async () => {
    const { agent, me } = await onboardedAgent(ctx);
    const first = await readyFeed(agent);
    await respond(agent, first.card.activityId, 'like').expect(200);
    await respond(agent, first.card.activityId, 'pass').expect(200);
    const rows = ctx.db.prepare('SELECT response FROM user_activity_responses WHERE user_id = ?').all(me.user.id);
    expect(rows).toEqual([{ response: 'liked' }]);
  });

  it('rejects bad input', async () => {
    const { agent } = await onboardedAgent(ctx);
    const first = await readyFeed(agent);
    expect((await respond(agent, first.card.activityId, 'superlike')).status).toBe(400);
    expect((await agent.post(`/api/feed/${first.card.activityId}/respond`).send({})).status).toBe(400);
    expect((await agent.post('/api/feed/abc/respond').send({ action: 'like' })).status).toBe(400);
    expect((await respond(agent, 999999, 'like')).status).toBe(404);
  });
});

describe('personalization through the feed', () => {
  it('never shows activities whose only categories the user rated "not for me"', async () => {
    const everythingZero = Object.fromEntries(
      ['nature_parks', 'outdoor_adventure', 'sports_spectating', 'fitness_participating', 'bars_nightlife', 'live_music', 'movies_theater', 'history_museums', 'art_galleries', 'classes_workshops', 'shopping_markets', 'spa_wellness', 'family_games', 'coffee_dessert'].map((c) => [c, 0]),
    );
    const { agent } = await onboardedAgent(ctx, { ratings: { ...everythingZero, restaurants: 4 } });
    let f: FeedState = await readyFeed(agent);
    let shown = 0;
    while (f.status === 'ready') {
      expect(f.card.categories, f.card.name).toContain('Restaurants');
      shown++;
      // Pass (not like): liking would show appetite for these categories and rightly lift the filter.
      f = (await respond(agent, f.card.activityId, 'pass').expect(200)).body;
    }
    expect(shown).toBeGreaterThan(0);
    expect(shown).toBeLessThan(15);
  });

  it('ranks by stated preference: loved categories come before disliked ones', async () => {
    const { agent } = await onboardedAgent(ctx, { ratings: { live_music: 4, spa_wellness: 1 } });
    const first = await readyFeed(agent);
    const order: string[][] = [first.card.categories];
    let f: FeedState = first;
    for (let i = 0; i < 8 && f.status === 'ready'; i++) {
      f = (await respond(agent, f.card.activityId, 'like').expect(200)).body;
      if (f.status === 'ready') order.push(f.card.categories);
    }
    expect(order.slice(0, 4).some((c) => c.includes('Live music'))).toBe(true);
  });
});

describe('caching and photos', () => {
  it('serving the feed costs no Google requests once an area is cached', async () => {
    const a = await onboardedAgent(ctx);
    await readyFeed(a.agent);
    const searches = fake.searches;
    expect(searches).toBe(44);
    const b = await onboardedAgent(ctx); // a second user in the same city
    expect((await feed(b.agent)).status).toBe('ready'); // immediately: no waiting, no fetching
    for (let i = 0; i < 5; i++) await feed(a.agent);
    expect(fake.searches).toBe(searches);
  });

  it('users in the same metro share one set of API calls (suburbs snap to the major city)', async () => {
    const a = await onboardedAgent(ctx);
    await readyFeed(a.agent);
    const b = await onboardedAgent(ctx, { city: { city: 'Round Rock', state: 'TX' } });
    const f = await feed(b.agent);
    expect(f.status).toBe('ready');
    expect(f.status === 'ready' && f.area).toBe('Austin, TX');
    expect(fake.searches).toBe(44);
  });

  it('looks the featured business up live for each card view and keeps nothing from the answer', async () => {
    const { agent } = await onboardedAgent(ctx);
    const first = await readyFeed(agent);
    const before = fake.lookups.length;
    expect(before).toBeGreaterThan(0);
    await feed(agent);
    expect(fake.lookups.length).toBe(before + 1); // no cross-request cache
    expect(first.card.place!.name).toMatch(/^Demo /);
    const cols = (ctx.db.prepare('PRAGMA table_info(places)').all() as { name: string }[]).map((c) => c.name);
    expect(cols).not.toEqual(expect.arrayContaining(['name']));
    expect(JSON.stringify(ctx.db.prepare('SELECT * FROM places').all())).not.toContain('Demo ');
  });

  it('a card shown at the monthly lookup cap still works, it just names no business', async () => {
    const capped = makeApp({ client: new CountingFake(), config: { monthlyDetailsCap: 0 } });
    const { agent } = await onboardedAgent(capped);
    expect((await agent.get('/api/feed')).body.status).toBe('preparing');
    await settle(capped);
    const f = (await agent.get('/api/feed')).body as Extract<FeedState, { status: 'ready' }>;
    expect(f.status).toBe('ready');
    expect(f.card.place).toBeNull();
    expect(f.card.description.split(/(?<=[.!?])\s+/)).toHaveLength(1);
    capped.cleanup();
  });

  it('shows a card when Google no longer knows the place', async () => {
    class Gone extends CountingFake {
      override async getDetails() {
        return null;
      }
    }
    const gone = makeApp({ client: new Gone() });
    const { agent } = await onboardedAgent(gone);
    await agent.get('/api/feed');
    await settle(gone);
    const f = (await agent.get('/api/feed')).body as Extract<FeedState, { status: 'ready' }>;
    expect(f.status).toBe('ready');
    expect(f.card.place).toBeNull();
    gone.cleanup();
  });

  it('with ratings off, cards carry no Google rating', async () => {
    const plain = makeApp({ client: new CountingFake(), config: { detailsRatings: false } });
    const { agent } = await onboardedAgent(plain);
    await agent.get('/api/feed');
    await settle(plain);
    const f = (await agent.get('/api/feed')).body as Extract<FeedState, { status: 'ready' }>;
    expect(f.card.place).toMatchObject({ rating: null });
    expect(f.card.description).not.toMatch(/rated/);
    plain.cleanup();
  });
});

describe('edge cases', () => {
  it('a user with no location gets a clear status, not an error', async () => {
    const { agent } = await signedInAgent(ctx);
    expect((await agent.get('/api/feed')).body).toEqual({ status: 'unavailable', reason: 'no-location' });
  });

  it('works for live device coordinates too, snapping to the nearest major city', async () => {
    const { agent } = await signedInAgent(ctx);
    await agent.put('/api/profile/location').send({ mode: 'device', latitude: 30.35, longitude: -97.7 }).expect(200);
    const f = await agent.get('/api/feed');
    expect(f.body).toMatchObject({ status: 'preparing', area: 'Austin, TX' });
    await settle(ctx);
  });

  it('is empty (not broken) when the user is too far from any fetched business', async () => {
    const { agent } = await onboardedAgent(ctx);
    await readyFeed(agent);
    // Shrink the max distance so nothing the area holds is within reach.
    (ctx.places.config as { feedMaxDistanceKm: number }).feedMaxDistanceKm = 0.05;
    expect(await feed(agent)).toEqual({ status: 'empty', area: 'Austin, TX' });
  });
});
