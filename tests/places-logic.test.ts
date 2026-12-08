import { describe, expect, it } from 'vitest';
import { loadCatalog, parseCatalog } from '../server/catalog.ts';
import { BLURBS } from '../server/blurbs.ts';
import { CATEGORIES } from '../shared/constants.ts';
import { dedupePlaces, normalizeName } from '../server/places/dedup.ts';
import { PRIOR_MEAN, TOP_PLACES_KEPT, adjustedRating, rateActivity } from '../server/places/rating.ts';
import { resolveSearchTerm } from '../server/places/terms.ts';
import {
  MIN_NEW_REVIEWS,
  activityGrowth,
  markTrending,
  median,
  pickBaseline,
  type Growth,
} from '../server/places/trending.ts';
import type { RawPlace } from '../server/places/types.ts';

const raw = (id: string, name: string, o: Partial<RawPlace> = {}): RawPlace => ({
  googlePlaceId: id,
  name,
  address: null,
  latitude: 30.27,
  longitude: -97.74,
  rating: 4.5,
  reviewCount: 100,
  priceLevel: null,
  photoName: null,
  websiteUrl: null,
  types: [],
  businessStatus: 'OPERATIONAL',
  ...o,
});

describe('adjusted rating', () => {
  it('a perfect score from 3 reviews does not outrank 4.7 from 3,000', () => {
    expect(adjustedRating(5.0, 3)).toBeLessThan(adjustedRating(4.7, 3000));
  });

  it('no reviews means the prior; huge volume means the raw rating', () => {
    expect(adjustedRating(5, 0)).toBeCloseTo(PRIOR_MEAN);
    expect(adjustedRating(4.0, 1_000_000)).toBeCloseTo(4.0, 2);
  });

  it('moves toward the raw rating as reviews grow, from either side', () => {
    const counts = [1, 10, 50, 200, 1000];
    const above = counts.map((n) => adjustedRating(4.9, n));
    const below = counts.map((n) => adjustedRating(3.5, n));
    expect([...above].sort((a, b) => a - b)).toEqual(above);
    expect([...below].sort((a, b) => b - a)).toEqual(below);
  });
});

describe('activity rating', () => {
  it('selects the top places by adjusted rating (so a 5.0 from 2 reviews is not "top")', () => {
    const places = [
      { id: 'a', rating: 5.0, reviewCount: 2 },
      { id: 'b', rating: 4.7, reviewCount: 3000 },
      { id: 'c', rating: 4.5, reviewCount: 800 },
      { id: 'd', rating: 4.4, reviewCount: 500 },
      { id: 'e', rating: 4.3, reviewCount: 200 },
      { id: 'f', rating: 4.6, reviewCount: 1200 },
      { id: 'g', rating: 3.0, reviewCount: 900 },
    ];
    const { kept, rating, reviewTotal } = rateActivity(places);
    expect(kept).toHaveLength(TOP_PLACES_KEPT);
    expect(kept.map((k) => k.place.id)).toEqual(['b', 'f', 'c', 'd', 'e']);
    expect(kept.map((k) => k.place.id)).not.toContain('g');
    // activity rating = mean of the top three adjusted ratings
    const top3 = kept.slice(0, 3).map((k) => k.adjusted);
    expect(rating).toBeCloseTo(top3.reduce((s, v) => s + v, 0) / 3);
    expect(reviewTotal).toBe(3000 + 1200 + 800 + 500 + 200);
  });

  it('works with fewer than three places, and with none', () => {
    expect(rateActivity([{ rating: 4.6, reviewCount: 400 }]).rating).toBeCloseTo(adjustedRating(4.6, 400));
    expect(rateActivity([]).kept).toEqual([]);
  });
});

describe('de-duplication', () => {
  it('collapses repeats of the same Google place id, keeping the higher review count', () => {
    const { unique, canonicalId } = dedupePlaces([raw('x', 'Zilker Park', { reviewCount: 10 }), raw('x', 'Zilker Park', { reviewCount: 50 })]);
    expect(unique).toHaveLength(1);
    expect(unique[0].reviewCount).toBe(50);
    expect(canonicalId.get('x')).toBe('x');
  });

  it('collapses duplicate listings: same name, within ~100 m; the higher review count wins', () => {
    const a = raw('a', 'Barton Springs Pool', { reviewCount: 40, latitude: 30.2640 });
    const b = raw('b', 'Barton Springs Pool', { reviewCount: 9000, latitude: 30.26420 }); // ~22 m away
    const { unique, canonicalId } = dedupePlaces([a, b]);
    expect(unique.map((u) => u.googlePlaceId)).toEqual(['b']);
    expect(canonicalId.get('a')).toBe('b'); // the loser is re-pointed at the survivor
    expect(canonicalId.get('b')).toBe('b');
  });

  it('keeps the first listing on a review-count tie', () => {
    const { unique } = dedupePlaces([raw('a', 'Cafe Uno', { reviewCount: 5 }), raw('b', 'Cafe Uno', { reviewCount: 5 })]);
    expect(unique.map((u) => u.googlePlaceId)).toEqual(['a']);
  });

  it('does not merge the same name when the places are far apart (chains)', () => {
    const { unique } = dedupePlaces([raw('a', 'Torchys Tacos', { latitude: 30.27 }), raw('b', 'Torchys Tacos', { latitude: 30.31 })]);
    expect(unique).toHaveLength(2);
  });

  it('does not merge different names that happen to be close', () => {
    const { unique } = dedupePlaces([raw('a', 'Mozart’s Coffee'), raw('b', 'Lakeside Bistro', { latitude: 30.27001 })]);
    expect(unique).toHaveLength(2);
  });

  it('matches names ignoring case, punctuation, accents, "&"/"and" and a leading "The"', () => {
    expect(normalizeName('The Daily Grind & Co.')).toBe(normalizeName('daily grind and co'));
    expect(normalizeName('Café Güero')).toBe(normalizeName('CAFE GUERO'));
    const { unique } = dedupePlaces([raw('a', 'The Pecan Grill'), raw('b', 'Pecan Grill!', { latitude: 30.27003 })]);
    expect(unique).toHaveLength(1);
  });

  it('maps every input id to a surviving listing', () => {
    const input = [raw('a', 'One'), raw('b', 'Two', { latitude: 30.4 }), raw('c', 'One', { reviewCount: 500, latitude: 30.27005 }), raw('a', 'One')];
    const { unique, canonicalId } = dedupePlaces(input);
    const survivors = new Set(unique.map((u) => u.googlePlaceId));
    for (const p of input) expect(survivors.has(canonicalId.get(p.googlePlaceId)!)).toBe(true);
    expect(unique).toHaveLength(2);
  });
});

describe('trending', () => {
  const day = 86_400_000;
  const now = new Date('2026-12-08T00:00:00Z');
  const ago = (days: number) => new Date(now.getTime() - days * day).toISOString();

  it('uses a baseline snapshot at least 1.5 days old, closest to a week', () => {
    const snaps = [
      { takenAt: ago(0), reviewCount: 130 },
      { takenAt: ago(1), reviewCount: 125 },
      { takenAt: ago(3), reviewCount: 120 },
      { takenAt: ago(6.5), reviewCount: 110 },
      { takenAt: ago(20), reviewCount: 80 },
    ];
    expect(pickBaseline(snaps, now)!.reviewCount).toBe(110);
    expect(pickBaseline([{ takenAt: ago(1), reviewCount: 1 }, { takenAt: ago(0), reviewCount: 2 }], now)).toBeNull();
    expect(pickBaseline([], now)).toBeNull();
  });

  it('measures relative growth per day, ignoring places with no history', () => {
    const g = activityGrowth(
      [
        { current: 200, snapshots: [{ takenAt: ago(7), reviewCount: 100 }] },
        { current: 999, snapshots: [] }, // new place: no baseline, ignored
      ],
      now,
    )!;
    expect(g.delta).toBe(100);
    expect(g.rate).toBeCloseTo(100 / 100 / 7);
    expect(activityGrowth([{ current: 5, snapshots: [] }], now)).toBeNull();
  });

  it('never counts review decreases as negative growth', () => {
    const g = activityGrowth([{ current: 90, snapshots: [{ takenAt: ago(7), reviewCount: 100 }] }], now)!;
    expect(g.delta).toBe(0);
  });

  const growth = (rate: number, delta = 40): Growth => ({ rate, delta });
  const cityOf = (rates: (Growth | null)[]) => new Map(rates.map((g, i) => [i, g] as const));

  it('flags an activity growing much faster than the city median, and only that one', () => {
    const r = markTrending(cityOf([growth(0.002), growth(0.0025), growth(0.003), growth(0.002), growth(0.0028), growth(0.02)]));
    expect([...r].filter(([, v]) => v.trending).map(([k]) => k)).toEqual([5]);
    expect(r.get(5)!.ratio).toBeGreaterThan(5);
  });

  it('requires a clear margin over the median, not just being above it', () => {
    const r = markTrending(cityOf([growth(0.002), growth(0.002), growth(0.002), growth(0.002), growth(0.0025), growth(0.0027)]));
    expect([...r.values()].some((v) => v.trending)).toBe(false);
  });

  it('requires a minimum number of new reviews, so tiny counts cannot trend', () => {
    const r = markTrending(cityOf([growth(0.002), growth(0.002), growth(0.002), growth(0.002), growth(0.002), growth(0.05, MIN_NEW_REVIEWS - 1)]));
    expect(r.get(5)!.trending).toBe(false);
  });

  it('flags nothing when there are too few activities to define a median', () => {
    const r = markTrending(cityOf([growth(0.001), growth(0.05)]));
    expect([...r.values()].some((v) => v.trending)).toBe(false);
  });

  it('never flags activities without history, and handles a city that is flat (median 0)', () => {
    const r = markTrending(cityOf([null, growth(0, 0), growth(0, 0), growth(0, 0), growth(0, 0), growth(0.004, 12)]));
    expect(r.get(0)).toEqual({ trending: false, ratio: null });
    expect(r.get(5)!.trending).toBe(true); // flat city, one clear riser
    expect(r.get(1)!.trending).toBe(false);
  });

  it('median helper', () => {
    expect(median([])).toBe(0);
    expect(median([3, 1, 2])).toBe(2);
    expect(median([4, 1, 3, 2])).toBe(2.5);
  });
});

describe('search terms', () => {
  it('uses plain terms as written', () => {
    expect(resolveSearchTerm('kayak rentals', 'austin-tx')).toBe('kayak rentals');
  });
  it('localizes the [bracketed] regional-specialty placeholder per city, with a sane default', () => {
    expect(resolveSearchTerm('[regional specialty, e.g. barbecue]', 'philadelphia-pa')).toBe('cheesesteak');
    expect(resolveSearchTerm('[regional specialty, e.g. barbecue]', 'boise-id')).toBe('popular local restaurant');
  });
});

describe('activity catalog', () => {
  const catalog = loadCatalog();

  it('loads all 44 activities from ACTIVITY_CATALOG.md with stable, unique ids', () => {
    expect(catalog).toHaveLength(44);
    expect(new Set(catalog.map((c) => c.id)).size).toBe(44);
    expect(catalog[0]).toMatchObject({
      id: 'sunset-kayak-paddle',
      name: 'Sunset kayak paddle',
      costLevel: 2,
      searchTerm: 'kayak rentals',
      categories: ['outdoor_adventure', 'nature_parks'],
    });
  });

  it('maps every category name onto a real onboarding category', () => {
    const slugs = new Set<string>(CATEGORIES.map((c) => c.slug));
    for (const c of catalog) {
      expect(c.categories.length).toBeGreaterThan(0);
      for (const s of c.categories) expect(slugs.has(s)).toBe(true);
      expect(new Set(c.categories).size).toBe(c.categories.length);
      expect(c.costLevel).toBeGreaterThanOrEqual(1);
      expect(c.costLevel).toBeLessThanOrEqual(4);
    }
  });

  it('folds "fitness" and "sports (participating)" into the one participating category, once', () => {
    const e = catalog.find((c) => c.id === 'drop-in-pickleball')!;
    expect(e.categories).toEqual(['fitness_participating']);
  });

  it('has a description for every template and no stale ones', () => {
    for (const c of catalog) expect(BLURBS[c.id], c.id).toBeTruthy();
    const ids = new Set(catalog.map((c) => c.id));
    for (const id of Object.keys(BLURBS)) expect(ids.has(id), `stale blurb ${id}`).toBe(true);
  });

  it('fails loudly on an unknown category, bad cost or duplicate', () => {
    const table = (row: string) => `| Activity | Categories | Cost | Term |\n|---|---|---|---|\n${row}`;
    expect(() => parseCatalog(table('| Foo | skydiving | $ | foo |'))).toThrow(/unknown category/);
    expect(() => parseCatalog(table('| Foo | restaurants | free | foo |'))).toThrow(/bad cost/);
    expect(() => parseCatalog(table('| Foo | restaurants | $ | foo |\n| Foo | restaurants | $ | foo |'))).toThrow(/duplicate/);
    expect(() => parseCatalog('no table here')).toThrow(/no activities/);
  });
});
