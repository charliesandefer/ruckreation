import { describe, expect, it } from 'vitest';
import {
  BUDGET_PENALTY_PER_SQ_LEVEL,
  DEFAULT_WEIGHTS,
  budgetPenalty,
  effectivePrice,
  learnedAffinities,
  pickPlace,
  preferenceScore,
  qualityScore,
  rank,
  signalWeight,
  type Candidate,
  type PlaceOption,
  type Signal,
  type UserInput,
} from '../server/ranking.ts';

const ORIGIN = { latitude: 30.27, longitude: -97.74 };
const KM = 1 / 111.2; // degrees of latitude per km, close enough for tests

const user = (o: Partial<UserInput> = {}): UserInput => ({ ...ORIGIN, budgetLevel: 2, preferences: {}, ...o });
const place = (id: number, km = 1, adj = 4.5, priceLevel: number | null = null): PlaceOption => ({
  placeId: id,
  latitude: ORIGIN.latitude + km * KM,
  longitude: ORIGIN.longitude,
  adjustedRating: adj,
  priceLevel,
});
const cand = (id: number, o: Partial<Candidate> = {}): Candidate => ({
  activityId: id,
  templateId: `t${id}`,
  categories: ['restaurants'],
  costLevel: 1,
  adjustedRating: 4.5,
  trending: false,
  places: [place(id)],
  ...o,
});
const order = (r: ReturnType<typeof rank>) => r.map((x) => x.candidate.activityId);
const score = (r: ReturnType<typeof rank>, id: number) => r.find((x) => x.candidate.activityId === id)!.score;

describe('score components', () => {
  it('quality maps adjusted rating onto 0..1 and clamps', () => {
    expect(qualityScore(3)).toBe(0);
    expect(qualityScore(3.5)).toBe(0);
    expect(qualityScore(4.25)).toBeCloseTo(0.5);
    expect(qualityScore(5)).toBe(1);
    expect(qualityScore(5.4)).toBe(1);
  });

  it('preference blends best and average category; unrated counts as 2', () => {
    expect(preferenceScore(['a'], { a: 4 })).toBe(1);
    expect(preferenceScore(['a'], { a: 0 })).toBe(0);
    expect(preferenceScore(['a', 'b'], { a: 4, b: 0 })).toBeCloseTo((0.5 * 4 + 0.5 * 2) / 4);
    expect(preferenceScore(['a'], {})).toBeCloseTo(0.5);
  });

  it('budget penalty is zero at or under budget and grows quadratically over it', () => {
    expect(budgetPenalty(2, 2)).toBe(0);
    expect(budgetPenalty(1, 3)).toBe(0);
    expect(budgetPenalty(3, 2)).toBeCloseTo(BUDGET_PENALTY_PER_SQ_LEVEL);
    expect(budgetPenalty(4, 2)).toBeCloseTo(BUDGET_PENALTY_PER_SQ_LEVEL * 4);
    expect(budgetPenalty(4, null)).toBe(0);
  });

  it('price comes from Google when it says, else from the catalog; free shows as $', () => {
    expect(effectivePrice(2, place(1, 1, 4.5, null))).toBe(2);
    expect(effectivePrice(1, place(1, 1, 4.5, 4))).toBe(4);
    expect(effectivePrice(3, place(1, 1, 4.5, 0))).toBe(1);
  });
});

describe('ordering', () => {
  it('ranks by stated category preference', () => {
    const r = rank(
      [cand(1, { categories: ['bars'] }), cand(2, { categories: ['museums'] }), cand(3, { categories: ['parks'] })],
      user({ preferences: { bars: 1, museums: 4, parks: 2 } }),
    );
    expect(order(r)).toEqual([2, 3, 1]);
  });

  it('ranks by review quality', () => {
    const r = rank([cand(1, { adjustedRating: 4.1 }), cand(2, { adjustedRating: 4.8 }), cand(3, { adjustedRating: 4.4 })], user());
    expect(order(r)).toEqual([2, 3, 1]);
  });

  it('ranks closer activities higher, using the distance to the featured business', () => {
    const r = rank([cand(1, { places: [place(1, 20)] }), cand(2, { places: [place(2, 2)] }), cand(3, { places: [place(3, 9)] })], user());
    expect(order(r)).toEqual([2, 3, 1]);
    expect(r.find((x) => x.candidate.activityId === 2)!.distanceKm).toBeCloseTo(2, 1);
  });

  it('drops anything beyond the max distance, and the cutoff is adjustable', () => {
    const cs = [cand(1, { places: [place(1, 10)] }), cand(2, { places: [place(2, 39)] }), cand(3, { places: [place(3, 41)] })];
    expect(order(rank(cs, user()))).toEqual([1, 2]);
    expect(order(rank(cs, user(), [], { maxDistanceKm: 15 }))).toEqual([1]);
    expect(order(rank(cs, user(), [], { maxDistanceKm: 100 }))).toHaveLength(3);
  });

  it('breaks exact ties by activity id so the order is stable', () => {
    const r = rank([cand(5), cand(2), cand(9)], user());
    expect(order(r)).toEqual([2, 5, 9]);
    expect(order(rank([cand(9), cand(5), cand(2)], user()))).toEqual([2, 5, 9]);
  });

  it('returns nothing for no candidates', () => {
    expect(rank([], user())).toEqual([]);
  });
});

describe('featured business', () => {
  it('prefers a slightly lower-rated place that is much closer', () => {
    const c = cand(1, { places: [place(10, 30, 4.8), place(11, 2, 4.6)] });
    expect(pickPlace(c, user(), 40)!.place.placeId).toBe(11);
  });

  it('still takes a clearly better place when the distances are similar', () => {
    const c = cand(1, { places: [place(10, 5, 4.2), place(11, 6, 4.8)] });
    expect(pickPlace(c, user(), 40)!.place.placeId).toBe(11);
  });

  it('ignores places out of range, and returns null if none are in range', () => {
    const c = cand(1, { places: [place(10, 50, 5), place(11, 5, 4)] });
    expect(pickPlace(c, user(), 40)!.place.placeId).toBe(11);
    expect(pickPlace(cand(2, { places: [place(12, 90)] }), user(), 40)).toBeNull();
  });
});

describe('budget fit', () => {
  it('penalizes but never removes activities above budget', () => {
    const r = rank([cand(1, { costLevel: 1 }), cand(2, { costLevel: 4 })], user({ budgetLevel: 2 }));
    expect(order(r)).toEqual([1, 2]); // still shown...
    expect(score(r, 1) - score(r, 2)).toBeCloseTo(BUDGET_PENALTY_PER_SQ_LEVEL * 4); // ...2 levels over = 0.32 lower
  });

  it('does not penalize anything at or under budget', () => {
    const r = rank([cand(1, { costLevel: 1 }), cand(2, { costLevel: 2 })], user({ budgetLevel: 2 }));
    expect(score(r, 1)).toBeCloseTo(score(r, 2));
  });

  it('a big-enough preference gap still beats a small price overshoot', () => {
    const r = rank(
      [cand(1, { categories: ['loved'], costLevel: 3 }), cand(2, { categories: ['meh'], costLevel: 1 })],
      user({ budgetLevel: 2, preferences: { loved: 4, meh: 1 } }),
    );
    expect(order(r)).toEqual([1, 2]); // 0.225 of preference beats a 0.08 penalty
  });

  it('uses the featured place’s Google price level over the catalog tier', () => {
    const r = rank([cand(1, { costLevel: 1, places: [place(1, 1, 4.5, 4)] })], user({ budgetLevel: 1 }));
    expect(r[0].price).toBe(4);
    expect(r[0].parts.budgetPenalty).toBeCloseTo(BUDGET_PENALTY_PER_SQ_LEVEL * 9);
  });
});

describe('trending', () => {
  it('gives trending activities a small boost equal to its weight', () => {
    const r = rank([cand(1), cand(2, { trending: true })], user());
    expect(order(r)).toEqual([2, 1]);
    expect(score(r, 2) - score(r, 1)).toBeCloseTo(DEFAULT_WEIGHTS.trending);
  });

  it('is too small to beat a clearly better match', () => {
    const r = rank(
      [cand(1, { trending: true, categories: ['a'] }), cand(2, { categories: ['b'] })],
      user({ preferences: { a: 2, b: 3 } }),
    );
    expect(order(r)).toEqual([2, 1]);
  });
});

describe('"not for me" (rating 0) filter', () => {
  it('removes activities whose every category is rated 0', () => {
    const r = rank([cand(1, { categories: ['bars'] }), cand(2, { categories: ['bars', 'music'] }), cand(3)], user({ preferences: { bars: 0, music: 0 } }));
    expect(order(r)).toEqual([3]);
  });

  it('keeps an activity if even one of its categories is not 0', () => {
    const r = rank([cand(1, { categories: ['bars', 'music'] })], user({ preferences: { bars: 0, music: 3 } }));
    expect(order(r)).toEqual([1]);
  });

  it('does not treat an unrated category as 0', () => {
    expect(order(rank([cand(1, { categories: ['bars'] })], user({ preferences: {} })))).toEqual([1]);
  });

  it('lifts the filter when behavior shows real interest in the category (net two likes)', () => {
    const like = (n: number): Signal => ({ templateId: `x${n}`, categories: ['bars'], kind: 'like' });
    const c = [cand(1, { categories: ['bars'] })];
    const u = user({ preferences: { bars: 0 } });
    expect(order(rank(c, u, []))).toEqual([]);
    expect(order(rank(c, u, [like(1)]))).toEqual([]); // one like isn't enough
    expect(order(rank(c, u, [like(1), like(2)]))).toEqual([1]);
    const pass: Signal = { templateId: 'x3', categories: ['bars'], kind: 'pass' };
    expect(order(rank(c, u, [like(1), like(2), pass, pass]))).toEqual([]); // passes cancel it out again
  });
});

describe('learned preference from behavior', () => {
  const sig = (kind: 'like' | 'pass' | 'done', categories: string[], templateId = 'other'): Signal => ({ templateId, categories, kind });

  it('with no history, learning contributes nothing', () => {
    const r = rank([cand(1)], user());
    expect(r[0].parts.learned).toBe(0);
  });

  it('a pass slightly deprioritizes the category: enough to break a tie, not enough to override a preference gap', () => {
    const tie = rank([cand(1, { categories: ['a'] }), cand(2, { categories: ['b'] })], user({ preferences: { a: 3, b: 3 } }), [sig('pass', ['a'])]);
    expect(order(tie)).toEqual([2, 1]);

    const gap = rank([cand(1, { categories: ['a'] }), cand(2, { categories: ['b'] })], user({ preferences: { a: 3, b: 2 } }), [sig('pass', ['a'])]);
    expect(order(gap)).toEqual([1, 2]);
  });

  it('repeated passes deprioritize more, and can eventually flip a preference gap', () => {
    const passes = Array.from({ length: 8 }, (_, i) => sig('pass', ['a'], `p${i}`));
    const one = score(rank([cand(1, { categories: ['a'] })], user({ preferences: { a: 3 } }), passes.slice(0, 1)), 1);
    const many = score(rank([cand(1, { categories: ['a'] })], user({ preferences: { a: 3 } }), passes), 1);
    expect(many).toBeLessThan(one);
    const flipped = rank([cand(1, { categories: ['a'] }), cand(2, { categories: ['b'] })], user({ preferences: { a: 3, b: 2 } }), passes);
    expect(order(flipped)).toEqual([2, 1]);
  });

  it('likes boost that category, and "done" counts a bit more than a like', () => {
    const base = score(rank([cand(1, { categories: ['a'] })], user()), 1);
    const liked = score(rank([cand(1, { categories: ['a'] })], user(), [sig('like', ['a'])]), 1);
    const done = score(rank([cand(1, { categories: ['a'] })], user(), [sig('done', ['a'])]), 1);
    expect(liked).toBeGreaterThan(base);
    expect(done).toBeGreaterThan(liked);
  });

  it('only touches categories the signals mention', () => {
    const r = rank([cand(1, { categories: ['a'] }), cand(2, { categories: ['b'] })], user(), [sig('like', ['a'])]);
    expect(r.find((x) => x.candidate.activityId === 2)!.parts.learned).toBe(0);
  });

  it('remembers the specific template as well as its categories', () => {
    const c = [cand(1, { templateId: 'escape-room', categories: ['games'] }), cand(2, { templateId: 'bowling', categories: ['games'] })];
    const r = rank(c, user(), [sig('pass', ['games'], 'escape-room')]);
    expect(order(r)).toEqual([2, 1]); // same category, but the passed template is lower
  });

  describe('reviews (Stage 3)', () => {
    const rating = (value: number | null, wouldRepeat?: boolean | null): Signal => ({
      templateId: 'x',
      categories: ['a'],
      kind: 'rating',
      value,
      wouldRepeat,
    });

    it('maps stars to -1..+1 around a neutral 3, doubled as evidence', () => {
      expect(signalWeight(rating(5))).toBe(2);
      expect(signalWeight(rating(4))).toBe(1);
      expect(signalWeight(rating(3))).toBe(0);
      expect(signalWeight(rating(1))).toBe(-2);
      expect(signalWeight(rating(0))).toBe(-2); // clamped
    });

    it('adds the would-try-again answer, with "no" weighing more than "yes"', () => {
      expect(signalWeight(rating(5, true))).toBe(3);
      expect(signalWeight(rating(3, false))).toBe(-1.5);
      expect(signalWeight(rating(1, false))).toBe(-3.5);
      expect(signalWeight(rating(null, true))).toBeCloseTo((0.625 + 0.5) * 2);
      expect(signalWeight(rating(null))).toBeCloseTo(1.25); // done, unrated
    });

    it('flows through ranking: love it up, hate it down, 3 stars neutral', () => {
      const s = (stars: number) => score(rank([cand(1, { categories: ['a'] })], user(), [rating(stars)]), 1);
      const none = score(rank([cand(1, { categories: ['a'] })], user()), 1);
      expect(s(5)).toBeGreaterThan(none);
      expect(s(1)).toBeLessThan(none);
      expect(s(3)).toBeCloseTo(none);
    });
  });

  it('affinities stay within -1..1 and shrink toward 0 with little evidence', () => {
    const a = learnedAffinities([sig('pass', ['a'])]);
    expect(a.byCategory.get('a')).toBeCloseTo(-0.25);
    const many = learnedAffinities(Array.from({ length: 100 }, () => sig('like', ['a'])));
    expect(many.byCategory.get('a')!).toBeLessThanOrEqual(1);
    expect(many.byCategory.get('a')!).toBeGreaterThan(0.9);
  });
});

describe('score breakdown', () => {
  it('is the weighted sum of its parts minus the budget penalty', () => {
    const r = rank([cand(1, { categories: ['a'], trending: true, costLevel: 4, adjustedRating: 4.4 })], user({ budgetLevel: 2, preferences: { a: 3 } }), [
      { templateId: 'z', categories: ['a'], kind: 'like' },
    ])[0];
    const w = DEFAULT_WEIGHTS;
    const expected =
      w.preference * r.parts.preference + w.quality * r.parts.quality + w.distance * r.parts.proximity + w.learned * r.parts.learned + w.trending * r.parts.trending - r.parts.budgetPenalty;
    expect(r.score).toBeCloseTo(expected, 10);
  });

  it('custom weights change the outcome', () => {
    const cs = [cand(1, { categories: ['a'], adjustedRating: 4.0 }), cand(2, { categories: ['b'], adjustedRating: 4.9 })];
    const u = user({ preferences: { a: 4, b: 1 } });
    expect(order(rank(cs, u))[0]).toBe(1);
    expect(order(rank(cs, u, [], { weights: { preference: 0.05, quality: 0.8 } }))[0]).toBe(2);
  });
});
