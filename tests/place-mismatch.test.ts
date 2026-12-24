import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { loadCatalog } from '../server/catalog.ts';
import { suspendUser } from '../server/moderation.ts';
import { FakePlacesClient } from '../server/places/fake.ts';
import { upsertArea } from '../server/places/areas.ts';
import { ingestArea } from '../server/places/ingest.ts';
import { clearPlaceReports, listFlaggedPlaces } from '../server/places/mismatch.ts';
import { looksLikeActivity, RULE_TEMPLATE_IDS } from '../server/places/relevance.ts';
import type { PlaceDetails, PlacesClient, RawPlace, SearchRequest } from '../server/places/types.ts';
import type { ActivityDetail, FeedState } from '../shared/constants.ts';
import { makeApp, onboardedAgent, settle, type TestContext } from './helpers.ts';

describe('does a search result look like its activity?', () => {
  const p = (name: string, types: string[]) => ({ name, types });

  it('drops results whose Google types and name fit nothing about the activity', () => {
    expect(looksLikeActivity('axe-throwing', p('Smile Bright Dental', ['dentist', 'health']))).toBe(false);
    expect(looksLikeActivity('sunset-kayak-paddle', p('Main Street Tax Service', ['accounting']))).toBe(false);
    expect(looksLikeActivity('escape-room', p('Joe’s Auto Repair', ['car_repair']))).toBe(false);
  });

  it('keeps results that match by type or by name', () => {
    expect(looksLikeActivity('axe-throwing', p('Bad Axe Throwing', ['sports_activity_location']))).toBe(true);
    expect(looksLikeActivity('axe-throwing', p('Lumberjaxe', ['bar']))).toBe(true); // name fits
    expect(looksLikeActivity('botanical-garden-afternoon', p('Zilker', ['botanical_garden']))).toBe(true); // type fits
  });

  it('cannot judge a result with no type data, so keeps it', () => {
    expect(looksLikeActivity('axe-throwing', p('Anything', []))).toBe(true);
  });

  it('has a rule for every catalog activity, and each rule accepts a business named for its own search term', () => {
    const entries = loadCatalog().filter((e) => !e.searchTerm.startsWith('['));
    expect(RULE_TEMPLATE_IDS.length).toBeGreaterThanOrEqual(loadCatalog().length);
    for (const e of loadCatalog()) expect(RULE_TEMPLATE_IDS, e.id).toContain(e.id);
    for (const e of entries) {
      // Same as the fake provider's naming: a result literally called after the search term must pass.
      const name = e.searchTerm.replace(/\b[a-z]/g, (c) => c.toUpperCase());
      expect(looksLikeActivity(e.id, { name, types: ['some_unrelated_type'] }), `${e.id}: ${name}`).toBe(true);
    }
  });
});

const T0 = new Date('2026-12-01T12:00:00Z');
const AUSTIN = { name: 'Austin', state: 'TX', latitude: 30.26715, longitude: -97.74306 };
const place = (id: string, name: string, o: Partial<RawPlace> = {}): RawPlace => ({
  googlePlaceId: id,
  name,
  latitude: AUSTIN.latitude + 0.01,
  longitude: AUSTIN.longitude,
  rating: 4.5,
  reviewCount: 200,
  businessStatus: 'OPERATIONAL',
  types: [],
  ...o,
});
class Scripted implements PlacesClient {
  answer: (term: string) => RawPlace[];
  constructor(answer: (term: string) => RawPlace[]) {
    this.answer = answer;
  }
  async searchText(req: SearchRequest) {
    return this.answer(req.query.split(' in ')[0]);
  }
  async getDetails(id: string): Promise<PlaceDetails | null> {
    return { name: `Live ${id}`, address: null, rating: 4.5, reviewCount: 10, websiteUrl: null };
  }
}

describe('ingestion does not force an activity into an area that has nothing for it', () => {
  let ctx: TestContext;
  afterEach(() => ctx.cleanup());
  const run = async (answer: (term: string) => RawPlace[]) => {
    ctx = makeApp({ client: new Scripted(answer), now: T0 });
    const area = upsertArea(ctx.db, AUSTIN, 30_000);
    await ingestArea(ctx.places, area.id);
  };
  const activeNames = () =>
    (ctx.db.prepare('SELECT t.id FROM activities a JOIN activity_templates t ON t.id = a.template_id WHERE a.active = 1').all() as { id: string }[]).map((r) => r.id);

  it('skips an activity whose only results are unrelated businesses', async () => {
    await run((term) =>
      term === 'axe throwing'
        ? [place('dentist', 'Smile Bright Dental', { types: ['dentist'] })]
        : term === 'kayak rentals'
          ? [place('kayak', 'Rainey Paddle Co', { types: ['sporting_goods_store'] })]
          : [],
    );
    expect(activeNames()).toEqual(['sunset-kayak-paddle']);
  });

  it('skips poorly reviewed or barely reviewed listings', async () => {
    await run((term) =>
      term === 'axe throwing'
        ? [place('new', 'Axe House', { reviewCount: 1 }), place('bad', 'Axe Lords', { rating: 2.9 })]
        : [],
    );
    expect(activeNames()).toEqual([]);
  });
});

describe('"This doesn\'t match the activity"', () => {
  let ctx: TestContext;
  beforeEach(() => {
    ctx = makeApp({ client: new FakePlacesClient(), config: { apiKey: 'AIza-mismatch-test', detailPlaces: 5 } });
  });
  afterEach(() => ctx.cleanup());
  type U = Awaited<ReturnType<typeof onboardedAgent>>;

  async function user() {
    const u = await onboardedAgent(ctx);
    await u.agent.get('/api/feed').expect(200);
    await settle(ctx);
    return u;
  }
  const firstActivity = () => (ctx.db.prepare('SELECT x.id FROM activities x WHERE x.active = 1 ORDER BY x.id LIMIT 1').get() as { id: number }).id;
  const detail = async (u: U, id: number) => (await u.agent.get(`/api/activities/${id}`).expect(200)).body as ActivityDetail;
  const notAMatch = (u: U, activity: number, place: number) => u.agent.post(`/api/activities/${activity}/places/${place}/not-a-match`);

  it('hides the business for the person who reported it, but not yet for others', async () => {
    const a = await user();
    const b = await user();
    const act = firstActivity();
    const before = await detail(a, act);
    expect(before.places.length).toBeGreaterThan(1);
    const bad = before.places[0]!;
    await notAMatch(a, act, bad.placeId).expect(200);
    await notAMatch(a, act, bad.placeId).expect(200); // repeating is harmless
    expect((await detail(a, act)).places.map((p) => p.placeId)).not.toContain(bad.placeId);
    expect((await detail(b, act)).places.map((p) => p.placeId)).toContain(bad.placeId);
  });

  it('hides it for everyone once enough different people agree; suspended people do not count', async () => {
    const a = await user();
    const b = await user();
    const c = await user();
    const act = firstActivity();
    const bad = (await detail(c, act)).places[0]!;
    await notAMatch(a, act, bad.placeId).expect(200);
    suspendUser(ctx.db, a.me.user.id, new Date());
    await notAMatch(b, act, bad.placeId).expect(200);
    expect((await detail(c, act)).places.map((p) => p.placeId)).toContain(bad.placeId); // only one live report
    const d = await user();
    await notAMatch(d, act, bad.placeId).expect(200);
    expect((await detail(c, act)).places.map((p) => p.placeId)).not.toContain(bad.placeId);
    const flagged = listFlaggedPlaces(ctx.db, 2);
    expect(flagged).toHaveLength(1);
    expect(flagged[0]).toMatchObject({ reports: 2, hidden: true });
    expect(clearPlaceReports(ctx.db, flagged[0]!.templateId, flagged[0]!.googlePlaceId)).toBe(3);
    expect((await detail(c, act)).places.map((p) => p.placeId)).toContain(bad.placeId);
  });

  it('is remembered through a refresh, which rebuilds the area’s businesses', async () => {
    const a = await user();
    const act = firstActivity();
    const bad = (await detail(a, act)).places[0]!;
    await notAMatch(a, act, bad.placeId).expect(200);
    const row = ctx.db.prepare('SELECT a.area_id, p.google_place_id FROM activities a, places p WHERE a.id = ? AND p.id = ?').get(act, bad.placeId) as { area_id: number; google_place_id: string };
    await ingestArea(ctx.places, row.area_id);
    expect((await detail(a, act)).places.map((p) => p.placeId)).not.toContain(bad.placeId);
    expect(ctx.db.prepare('SELECT 1 FROM place_mismatch_reports WHERE google_place_id = ?').get(row.google_place_id)).toBeTruthy();
  });

  it('the Discover card features a different business afterwards, and the activity vanishes if none are left', async () => {
    const a = await user();
    const feed = (await a.agent.get('/api/feed').expect(200)).body as Extract<FeedState, { status: 'ready' }>;
    const act = feed.card.activityId;
    for (const p of (await detail(a, act)).places) await notAMatch(a, act, p.placeId).expect(200);
    const all = ctx.db.prepare('SELECT place_id FROM activity_places WHERE activity_id = ?').all(act) as { place_id: number }[];
    for (const r of all) await notAMatch(a, act, r.place_id).expect(200);
    const next = (await a.agent.get('/api/feed').expect(200)).body as FeedState;
    if (next.status === 'ready') expect(next.card.activityId).not.toBe(act);
  });

  it('rejects a business that is not listed for the activity, and requires sign-in', async () => {
    const a = await user();
    const act = firstActivity();
    await notAMatch(a, act, 999_999).expect(404);
    await notAMatch(a, act, 0).expect(400);
    const anon = (await import('supertest')).default(ctx.app);
    await anon.post(`/api/activities/${act}/places/1/not-a-match`).expect(401);
  });
});
