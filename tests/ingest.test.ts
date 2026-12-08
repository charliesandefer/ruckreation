import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { nearestCity } from '../server/cities.ts';
import { getAreaByKey, upsertArea, type Area } from '../server/places/areas.ts';
import {
  dueAreas,
  ensureAreaData,
  ingestArea,
  purgeStalePlaces,
  refreshDueAreas,
} from '../server/places/ingest.ts';
import type { PhotoResult, PlacesClient, RawPlace, SearchRequest } from '../server/places/types.ts';
import { makeApp, settle, type TestContext } from './helpers.ts';

const DAY = 86_400_000;
const T0 = new Date('2026-12-01T12:00:00Z');
const AUSTIN = { name: 'Austin', state: 'TX', latitude: 30.26715, longitude: -97.74306 };

const place = (id: string, name: string, o: Partial<RawPlace> = {}): RawPlace => ({
  googlePlaceId: id,
  name,
  address: '1 Main St, Austin, TX 78701, USA',
  latitude: AUSTIN.latitude + 0.01,
  longitude: AUSTIN.longitude,
  rating: 4.5,
  reviewCount: 200,
  priceLevel: null,
  photoName: `places/${id}/photos/p`,
  websiteUrl: null,
  types: [],
  businessStatus: 'OPERATIONAL',
  ...o,
});

/** A scripted stand-in for Google: answers by matching the query text, and records every call. */
class ScriptedClient implements PlacesClient {
  calls: SearchRequest[] = [];
  photoCalls: string[] = [];
  failFor: RegExp | null = null;
  answer: (term: string, req: SearchRequest) => RawPlace[];
  constructor(answer: (term: string, req: SearchRequest) => RawPlace[]) {
    this.answer = answer;
  }
  async searchText(req: SearchRequest) {
    this.calls.push(req);
    if (this.failFor?.test(req.query)) throw new Error('boom');
    return this.answer(req.query.split(' in ')[0], req);
  }
  async getPhoto(name: string): Promise<PhotoResult> {
    this.photoCalls.push(name);
    return { bytes: Buffer.from('x'), contentType: 'image/png' };
  }
}

/** One unique business per search term, so every template resolves to its own activity. */
const onePerTerm = (reviews = () => 200) => (term: string) => [
  place(`g-${term}`, `${term} spot`, { reviewCount: reviews(), rating: 4.6 }),
];

let ctx: TestContext;
let client: ScriptedClient;
let area: Area;

function setup(answer = onePerTerm(), config = {}) {
  client = new ScriptedClient(answer);
  ctx = makeApp({ client, now: T0, config });
  area = upsertArea(ctx.db, AUSTIN, 30_000);
}
afterEach(() => {
  try {
    ctx?.cleanup();
  } catch {
    /* already cleaned up by a previous test */
  }
});

const count = (sql: string, ...args: (string | number)[]) =>
  (ctx.db.prepare(sql).get(...args) as { n: number }).n;

describe('ingestion', () => {
  beforeEach(() => setup());

  it('runs one Text Search per catalog template, anchored to the area, and stores activities', async () => {
    const r = await ingestArea(ctx.places, area.id);
    expect(r).toMatchObject({ templatesOk: 44, templatesFailed: 0, activities: 44 });
    expect(client.calls).toHaveLength(44);
    expect(client.calls[0]).toMatchObject({ latitude: AUSTIN.latitude, longitude: AUSTIN.longitude, radiusM: 30_000 });
    expect(client.calls.every((c) => c.query.endsWith(' in Austin, TX'))).toBe(true);
    expect(getAreaByKey(ctx.db, 'austin-tx')).toMatchObject({ refreshStatus: 'ready', lastRefreshedAt: T0.toISOString(), lastError: null });
  });

  it('localizes the regional-specialty template for the city', async () => {
    await ingestArea(ctx.places, area.id);
    expect(client.calls.some((c) => c.query === 'barbecue in Austin, TX')).toBe(true);
    expect(client.calls.some((c) => c.query.includes('['))).toBe(false);
  });

  it('stores one listing per business even when many searches return it', async () => {
    setup(() => [place('shared', 'Zilker Park')]);
    await ingestArea(ctx.places, area.id);
    expect(count('SELECT COUNT(*) AS n FROM places')).toBe(1);
    expect(count('SELECT COUNT(*) AS n FROM activities WHERE active = 1')).toBe(44);
  });

  it('collapses duplicate listings across searches, keeping the one with more reviews', async () => {
    setup((term) =>
      term === 'kayak rentals'
        ? [place('dup-a', 'Rainey Street Paddle', { reviewCount: 30 })]
        : term === 'beach'
          ? [place('dup-b', 'Rainey Street Paddle', { reviewCount: 900, latitude: AUSTIN.latitude + 0.01002 })]
          : [place(`g-${term}`, `${term} spot`)],
    );
    await ingestArea(ctx.places, area.id);
    const rows = ctx.db.prepare("SELECT google_place_id, review_count FROM places WHERE name = 'Rainey Street Paddle'").all() as {
      google_place_id: string;
      review_count: number;
    }[];
    expect(rows).toEqual([{ google_place_id: 'dup-b', review_count: 900 }]);
    // ...and the kayak activity points at the surviving listing
    const linked = ctx.db
      .prepare(
        `SELECT p.google_place_id AS id FROM activity_places ap JOIN activities a ON a.id = ap.activity_id
         JOIN places p ON p.id = ap.place_id WHERE a.template_id = 'sunset-kayak-paddle'`,
      )
      .all() as { id: string }[];
    expect(linked).toEqual([{ id: 'dup-b' }]);
  });

  it('filters closed, unrated and out-of-radius businesses', async () => {
    setup((term) =>
      term === 'kayak rentals'
        ? [
            place('closed', 'Closed Kayaks', { businessStatus: 'CLOSED_PERMANENTLY' }),
            place('unrated', 'Brand New Kayaks', { rating: null, reviewCount: 0 }),
            place('far', 'Far Kayaks', { latitude: AUSTIN.latitude + 1 }), // ~111 km away
            place('ok', 'Good Kayaks'),
          ]
        : [],
    );
    await ingestArea(ctx.places, area.id);
    const names = (ctx.db.prepare('SELECT name FROM places').all() as { name: string }[]).map((r) => r.name);
    expect(names).toEqual(['Good Kayaks']);
    expect(count('SELECT COUNT(*) AS n FROM activities WHERE active = 1')).toBe(1);
  });

  it('computes the review-weighted rating and keeps the best five, best first', async () => {
    setup((term) =>
      term === 'kayak rentals'
        ? [
            place('s', 'Tiny Perfect', { rating: 5.0, reviewCount: 3 }),
            place('b', 'Big Great', { rating: 4.7, reviewCount: 3000 }),
            place('c', 'C', { rating: 4.5, reviewCount: 800 }),
            place('d', 'D', { rating: 4.4, reviewCount: 500 }),
            place('e', 'E', { rating: 4.3, reviewCount: 200 }),
            place('f', 'F', { rating: 4.0, reviewCount: 900 }),
            place('g', 'G', { rating: 3.9, reviewCount: 700 }),
          ]
        : [],
    );
    await ingestArea(ctx.places, area.id);
    const act = ctx.db.prepare("SELECT id, adjusted_rating, place_count, review_total FROM activities WHERE template_id = 'sunset-kayak-paddle'").get() as {
      id: number;
      adjusted_rating: number;
      place_count: number;
      review_total: number;
    };
    const top = ctx.db
      .prepare('SELECT p.name FROM activity_places ap JOIN places p ON p.id = ap.place_id WHERE ap.activity_id = ? ORDER BY ap.position')
      .all(act.id) as { name: string }[];
    // The 5.0 from 3 reviews adjusts to ~4.25: it makes the top five, but nowhere near the top.
    expect(top.map((t) => t.name)).toEqual(['Big Great', 'C', 'D', 'E', 'Tiny Perfect']);
    expect(act.place_count).toBe(7);
    // Mean of the three best adjusted ratings: well below a naive average that would let the 5.0 in.
    expect(act.adjusted_rating).toBeGreaterThan(4.3);
    expect(act.adjusted_rating).toBeLessThan(4.7);
  });

  it('keeps activity ids stable across refreshes (responses depend on them)', async () => {
    await ingestArea(ctx.places, area.id);
    const before = ctx.db.prepare('SELECT id, template_id FROM activities ORDER BY id').all();
    ctx.setNow(new Date(T0.getTime() + 4 * DAY));
    await ingestArea(ctx.places, area.id);
    expect(ctx.db.prepare('SELECT id, template_id FROM activities ORDER BY id').all()).toEqual(before);
  });

  it('records a snapshot of every business on every refresh', async () => {
    await ingestArea(ctx.places, area.id);
    ctx.setNow(new Date(T0.getTime() + 4 * DAY));
    await ingestArea(ctx.places, area.id);
    expect(count('SELECT COUNT(*) AS n FROM place_snapshots')).toBe(2 * count('SELECT COUNT(*) AS n FROM places'));
  });

  it('deactivates an activity when a refresh finds nothing for it, and brings it back later', async () => {
    await ingestArea(ctx.places, area.id);
    client.answer = (term) => (term === 'escape room' ? [] : onePerTerm()(term));
    await ingestArea(ctx.places, area.id);
    expect(count("SELECT COUNT(*) AS n FROM activities WHERE template_id = 'escape-room' AND active = 0")).toBe(1);
    client.answer = onePerTerm();
    await ingestArea(ctx.places, area.id);
    expect(count("SELECT COUNT(*) AS n FROM activities WHERE template_id = 'escape-room' AND active = 1")).toBe(1);
  });

  it('ignores a second ingestion that starts while one is running', async () => {
    const [a, b] = await Promise.all([ingestArea(ctx.places, area.id), ingestArea(ctx.places, area.id)]);
    expect([a.skipped, b.skipped].sort()).toEqual([false, true]);
    expect(client.calls).toHaveLength(44);
  });

  it('does nothing without a provider', async () => {
    const bare = makeApp({ client: null });
    const a = upsertArea(bare.db, AUSTIN, 30_000);
    expect((await ingestArea(bare.places, a.id)).skipped).toBe(true);
    bare.cleanup();
  });
});

describe('failures and quota', () => {
  beforeEach(() => setup());

  it('keeps previous data for a template whose search fails, and does not mark the refresh complete', async () => {
    await ingestArea(ctx.places, area.id);
    const kayakSql = "SELECT id, adjusted_rating, review_total, place_count FROM activities WHERE template_id = 'sunset-kayak-paddle'";
    const kayakBefore = ctx.db.prepare(kayakSql).get();
    client.failFor = /kayak/;
    client.answer = (term) => [place(`new-${term}`, `${term} v2`, { reviewCount: 999 })];
    ctx.setNow(new Date(T0.getTime() + 4 * DAY));
    const r = await ingestArea(ctx.places, area.id);

    expect(r).toMatchObject({ templatesOk: 43, templatesFailed: 1, activities: 44 });
    expect(r.errors[0]).toMatch(/sunset-kayak-paddle/);
    expect(ctx.db.prepare(kayakSql).get()).toEqual(kayakBefore);
    const a = getAreaByKey(ctx.db, 'austin-tx')!;
    expect(a.refreshStatus).toBe('ready');
    expect(a.lastRefreshedAt).toBe(T0.toISOString()); // not advanced, so it is retried soon
    expect(a.lastError).toMatch(/boom/);
  });

  it('marks an area failed (with a reason) when nothing could be fetched', async () => {
    client.failFor = /./;
    const r = await ingestArea(ctx.places, area.id);
    expect(r.activities).toBe(0);
    expect(getAreaByKey(ctx.db, 'austin-tx')).toMatchObject({ refreshStatus: 'failed', lastError: expect.stringContaining('boom') });
  });

  it('stops at the monthly search cap and never exceeds it', async () => {
    setup(onePerTerm(), { monthlySearchCap: 10 });
    const r = await ingestArea(ctx.places, area.id);
    expect(client.calls).toHaveLength(10);
    expect(r.templatesOk).toBe(10);
    expect(r.templatesFailed).toBe(34);
    expect(ctx.places.usage('search', '2026-12')).toBe(10);
    expect(getAreaByKey(ctx.db, 'austin-tx')!.refreshStatus).toBe('ready'); // partial data is still usable

    await ingestArea(ctx.places, area.id); // second attempt the same month: no budget left
    expect(client.calls).toHaveLength(10);
  });

  it('gets a fresh budget in the next month', async () => {
    setup(onePerTerm(), { monthlySearchCap: 44 });
    await ingestArea(ctx.places, area.id);
    expect(client.calls).toHaveLength(44);
    ctx.setNow(new Date('2027-01-02T00:00:00Z'));
    await ingestArea(ctx.places, area.id);
    expect(client.calls).toHaveLength(88);
    expect(ctx.places.usage('search', '2027-01')).toBe(44);
  });
});

describe('refresh schedule (caching)', () => {
  beforeEach(() => setup());

  const mark = (a: Area, refreshedDaysAgo: number | null, activeDaysAgo: number | null) => {
    const iso = (d: number | null) => (d === null ? null : new Date(ctx.places.now().getTime() - d * DAY).toISOString());
    ctx.db
      .prepare('UPDATE areas SET last_refreshed_at = ?, last_active_at = ?, last_attempt_at = ?, refresh_status = ? WHERE id = ?')
      .run(iso(refreshedDaysAgo), iso(activeDaysAgo), iso(refreshedDaysAgo), 'ready', a.id);
  };

  it('does not refresh an area that was refreshed within the interval', async () => {
    mark(area, 1, 0);
    expect(dueAreas(ctx.places)).toEqual([]);
    expect(await refreshDueAreas(ctx.places)).toEqual([]);
    expect(client.calls).toHaveLength(0); // no Google requests at all: served from cache
  });

  it('refreshes an area past the interval (3 days) that has had recent users', async () => {
    mark(area, 4, 1);
    expect(dueAreas(ctx.places).map((a) => a.key)).toEqual(['austin-tx']);
    const rs = await refreshDueAreas(ctx.places);
    expect(rs).toHaveLength(1);
    expect(client.calls).toHaveLength(44);
    expect(dueAreas(ctx.places)).toEqual([]); // and it is not due again right away
  });

  it('skips areas with no recent users, however stale', () => {
    mark(area, 30, 20);
    expect(dueAreas(ctx.places)).toEqual([]);
    mark(area, 30, null);
    expect(dueAreas(ctx.places)).toEqual([]);
  });

  it('retries a never-refreshed active area, but not within the retry cooldown after a failure', () => {
    mark(area, null, 0);
    ctx.db.prepare('UPDATE areas SET last_attempt_at = NULL WHERE id = ?').run(area.id);
    expect(dueAreas(ctx.places)).toHaveLength(1);
    ctx.db.prepare('UPDATE areas SET last_attempt_at = ? WHERE id = ?').run(ctx.places.now().toISOString(), area.id);
    expect(dueAreas(ctx.places)).toEqual([]);
  });

  it('honors a configured interval', () => {
    setup(onePerTerm(), { refreshDays: 7 });
    mark(area, 5, 0);
    expect(dueAreas(ctx.places)).toEqual([]);
    mark(area, 8, 0);
    expect(dueAreas(ctx.places)).toHaveLength(1);
  });
});

describe('trending from snapshots', () => {
  it('flags the activity whose reviews grew far faster than the city median', async () => {
    let week = 0;
    setup((term) => [place(`g-${term}`, `${term} spot`, { reviewCount: term === 'escape room' ? (week ? 400 : 200) : week ? 204 : 200 })]);
    await ingestArea(ctx.places, area.id);
    expect(count('SELECT COUNT(*) AS n FROM activities WHERE trending = 1')).toBe(0); // no history yet

    week = 1;
    ctx.setNow(new Date(T0.getTime() + 7 * DAY));
    await ingestArea(ctx.places, area.id);
    const trending = ctx.db.prepare('SELECT template_id, trend_ratio FROM activities WHERE trending = 1').all() as {
      template_id: string;
      trend_ratio: number;
    }[];
    expect(trending.map((t) => t.template_id)).toEqual(['escape-room']);
    expect(trending[0].trend_ratio).toBeGreaterThan(1.5);
  });

  it('flags nothing when every activity grows at the same pace', async () => {
    let week = 0;
    setup((term) => [place(`g-${term}`, `${term} spot`, { reviewCount: week ? 220 : 200 })]);
    await ingestArea(ctx.places, area.id);
    week = 1;
    ctx.setNow(new Date(T0.getTime() + 7 * DAY));
    await ingestArea(ctx.places, area.id);
    expect(count('SELECT COUNT(*) AS n FROM activities WHERE trending = 1')).toBe(0);
  });
});

describe('retention (Google limits how long coordinates may be cached)', () => {
  beforeEach(() => setup());

  it('purges businesses not refreshed within the window and deactivates activities left empty', async () => {
    await ingestArea(ctx.places, area.id);
    const later = new Date(T0.getTime() + 31 * DAY);
    purgeStalePlaces(ctx.db, later, 30);
    expect(count('SELECT COUNT(*) AS n FROM places')).toBe(0);
    expect(count('SELECT COUNT(*) AS n FROM place_snapshots')).toBe(0);
    expect(count('SELECT COUNT(*) AS n FROM activities WHERE active = 1')).toBe(0);
  });

  it('keeps recently refreshed businesses', async () => {
    await ingestArea(ctx.places, area.id);
    purgeStalePlaces(ctx.db, new Date(T0.getTime() + 20 * DAY), 30);
    expect(count('SELECT COUNT(*) AS n FROM places')).toBe(44);
  });
});

describe('first visit to an area', () => {
  beforeEach(() => setup());

  it('starts one background ingestion and reports "preparing", then "ready"', async () => {
    expect(ensureAreaData(ctx.places, area)).toEqual({ status: 'preparing' });
    expect(ensureAreaData(ctx.places, getAreaByKey(ctx.db, 'austin-tx')!)).toEqual({ status: 'preparing' }); // does not start a second
    await settle(ctx);
    expect(client.calls).toHaveLength(44);
    expect(ensureAreaData(ctx.places, getAreaByKey(ctx.db, 'austin-tx')!)).toEqual({ status: 'ready' });
    expect(client.calls).toHaveLength(44); // ready areas cost nothing
  });

  it('limits how many brand-new areas can be started per day', async () => {
    setup(onePerTerm(), { maxNewAreasPerDay: 1 });
    const other = upsertArea(ctx.db, { name: 'Denver', state: 'CO', latitude: 39.74, longitude: -104.99 }, 30_000);
    expect(ensureAreaData(ctx.places, area)).toEqual({ status: 'preparing' });
    await settle(ctx);
    expect(ensureAreaData(ctx.places, other)).toEqual({ status: 'unavailable', reason: 'capacity' });
    ctx.setNow(new Date(T0.getTime() + DAY));
    expect(ensureAreaData(ctx.places, other)).toEqual({ status: 'preparing' });
    await settle(ctx);
  });

  it('reports unavailable without a provider, and backs off after a failure', async () => {
    const bare = makeApp({ client: null });
    const a = upsertArea(bare.db, AUSTIN, 30_000);
    expect(ensureAreaData(bare.places, a)).toEqual({ status: 'unavailable', reason: 'no-provider' });
    bare.cleanup();

    client.failFor = /./;
    ensureAreaData(ctx.places, area);
    await settle(ctx);
    expect(ensureAreaData(ctx.places, getAreaByKey(ctx.db, 'austin-tx')!)).toEqual({ status: 'unavailable', reason: 'failed' });
    expect(client.calls).toHaveLength(44); // no immediate retry storm
    ctx.setNow(new Date(T0.getTime() + 20 * 60 * 1000));
    expect(ensureAreaData(ctx.places, getAreaByKey(ctx.db, 'austin-tx')!)).toEqual({ status: 'preparing' });
    await settle(ctx);
  });
});

describe('area snapping', () => {
  it('maps suburbs and live coordinates onto the nearest major city so a metro costs one fetch', () => {
    expect(nearestCity(30.5083, -97.6789)).toMatchObject({ name: 'Austin', state: 'TX' }); // Round Rock
    expect(nearestCity(30.2672, -97.7431)).toMatchObject({ name: 'Austin', state: 'TX' });
    // San Marcos is ~45 km out: beyond the 40 km snap radius, so it is its own area.
    expect(nearestCity(29.88, -97.94)).toMatchObject({ name: 'San Marcos', state: 'TX' });
  });

  it('falls back to the nearest town of any size when no major city is close', () => {
    const c = nearestCity(46.8, -100.8); // North Dakota prairie, > 40 km from Bismarck's rival majors
    expect(c.distanceKm).toBeLessThan(60);
    expect(c.state).toBe('ND');
  });
});
