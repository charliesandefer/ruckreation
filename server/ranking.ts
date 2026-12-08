import { haversineKm } from './geo.ts';

/**
 * Ranking for the Discover feed. Pure functions, no database: everything the ranker needs
 * is passed in, so it can be tested with constructed inputs.
 *
 * score = w.preference * preference     (0..1)  how much the user likes the activity's categories
 *       + w.quality    * quality        (0..1)  review-adjusted rating of the activity
 *       + w.distance   * proximity      (0..1)  1 at the user's location, 0 at the max distance
 *       + w.learned    * learned        (-1..1) what likes/passes say about this user
 *       + w.trending   * trending       (0|1)   small bump
 *       - budget penalty                        grows with how far price exceeds budget
 *
 * Hard rules: nothing beyond the max distance; nothing whose every category the user rated
 * 0 ("not for me") unless their behavior says they like that category after all.
 * (Never resurfacing liked/passed/done activities is enforced where candidates are loaded.)
 */

export interface Weights {
  preference: number;
  quality: number;
  distance: number;
  learned: number;
  trending: number;
}

export const DEFAULT_WEIGHTS: Weights = {
  preference: 0.3,
  quality: 0.25,
  distance: 0.15,
  learned: 0.2,
  trending: 0.05,
};

export const DEFAULT_MAX_DISTANCE_KM = 40; // ~25 miles
/** Penalty per squared price level over budget: 1 level over = 0.08, 2 = 0.32, 3 = 0.72. */
export const BUDGET_PENALTY_PER_SQ_LEVEL = 0.08;
export const UNRATED_PREFERENCE = 2; // a category the user somehow never rated counts as "it's fine"

export const QUALITY_FLOOR = 3.5; // adjusted rating at/below this scores 0
export const QUALITY_CEILING = 5; // ...and at 5.0 scores 1

/** Likes needed (net of passes) before behavior overrides a 0 rating: see zeroFilterOverride. */
export const ZERO_OVERRIDE_AFFINITY = 0.3;

export interface PlaceOption {
  placeId: number;
  latitude: number;
  longitude: number;
  /** Bayesian-adjusted rating of this place. */
  adjustedRating: number;
  /** Google's 0..4 scale, or null when Google doesn't say. */
  priceLevel: number | null;
}

export interface Candidate {
  activityId: number;
  templateId: string;
  categories: string[];
  /** Catalog's typical cost tier, 1..4. */
  costLevel: number;
  adjustedRating: number;
  trending: boolean;
  places: PlaceOption[];
}

export interface UserInput {
  latitude: number;
  longitude: number;
  budgetLevel: number | null;
  /** category slug -> 0..4 */
  preferences: Record<string, number>;
}

// --- Learned preference ------------------------------------------------------------------

/**
 * One piece of evidence about what a user thinks of a template.
 *
 *  - `like` / `pass`: a swipe on Discover.
 *  - `done`: marked "already done" / completed, but never reviewed.
 *  - `rating`: a completed activity the user reviewed. `value` is 1-5 stars (null if they only
 *    answered "would you try something like this again?") and `wouldRepeat` is that yes/no
 *    (null if they only gave stars). A `rating` signal REPLACES the `done` signal for the same
 *    activity (see loadSignals in feed.ts); it is never sent alongside it.
 */
export type Signal = {
  templateId: string;
  categories: string[];
} & ({ kind: 'like' | 'pass' | 'done' } | { kind: 'rating'; value: number | null; wouldRepeat?: boolean | null });

/** A completed, reviewed activity is firmer evidence than a swipe, so it counts for more. */
export const REVIEW_EVIDENCE = 2;
export const WOULD_REPEAT_YES = 0.5;
export const WOULD_REPEAT_NO = -0.75; // "no" outweighs "yes": it's a stronger statement
/** Stars map to -1..+1 around a neutral 3. With no stars, "I did it" counts like 'done' (0.625 x 2 = 1.25). */
export const COMPLETED_NO_STARS = 0.625;

/**
 * How much a signal moves affinity.
 *
 *   like +1 · done +1.25 · pass -1
 *   review: (stars part + would-repeat part) x 2, e.g.
 *     5 stars + yes  = +3.0     4 stars + yes = +2.0     3 stars + yes = +1.0
 *     5 stars, no    = +0.5     3 stars, no   = -1.5     1 star + no   = -3.5
 */
export function signalWeight(s: Signal): number {
  switch (s.kind) {
    case 'like':
      return 1;
    case 'done':
      return 1.25; // liked it *and* has done it: slightly stronger than a like
    case 'pass':
      return -1;
    case 'rating': {
      const stars = s.value == null ? COMPLETED_NO_STARS : Math.max(-1, Math.min(1, (s.value - 3) / 2));
      const repeat = s.wouldRepeat == null ? 0 : s.wouldRepeat ? WOULD_REPEAT_YES : WOULD_REPEAT_NO;
      return (stars + repeat) * REVIEW_EVIDENCE;
    }
  }
}

const CATEGORY_SMOOTHING = 3; // a single pass moves a category by only 1/(1+3)
const TEMPLATE_SMOOTHING = 2;

export interface Affinities {
  byCategory: Map<string, number>;
  byTemplate: Map<string, number>;
}

const clamp = (n: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, n));

/** Smoothed per-category and per-template affinity, each in -1..1; no evidence = 0. */
export function learnedAffinities(signals: Signal[]): Affinities {
  const cat = new Map<string, { sum: number; n: number }>();
  const tpl = new Map<string, { sum: number; n: number }>();
  const add = (m: Map<string, { sum: number; n: number }>, key: string, w: number) => {
    const e = m.get(key) ?? { sum: 0, n: 0 };
    e.sum += w;
    e.n += 1;
    m.set(key, e);
  };
  for (const s of signals) {
    const w = signalWeight(s);
    for (const c of new Set(s.categories)) add(cat, c, w);
    add(tpl, s.templateId, w);
  }
  const finish = (m: Map<string, { sum: number; n: number }>, k: number) =>
    new Map([...m].map(([key, e]) => [key, clamp(e.sum / (e.n + k), -1, 1)]));
  return { byCategory: finish(cat, CATEGORY_SMOOTHING), byTemplate: finish(tpl, TEMPLATE_SMOOTHING) };
}

export function learnedScore(c: Candidate, a: Affinities): number {
  const cats = c.categories.map((x) => a.byCategory.get(x) ?? 0);
  const catAvg = cats.length ? cats.reduce((s, v) => s + v, 0) / cats.length : 0;
  return 0.6 * catAvg + 0.4 * (a.byTemplate.get(c.templateId) ?? 0);
}

// --- Components ----------------------------------------------------------------------------

export const qualityScore = (adjusted: number) =>
  clamp((adjusted - QUALITY_FLOOR) / (QUALITY_CEILING - QUALITY_FLOOR), 0, 1);

export const proximityScore = (distanceKm: number, maxKm: number) => clamp(1 - distanceKm / maxKm, 0, 1);

const ratingOf = (prefs: Record<string, number>, category: string) => prefs[category] ?? UNRATED_PREFERENCE;

/** Half "best category", half "average category", so one loved category isn't drowned out by a disliked one. */
export function preferenceScore(categories: string[], prefs: Record<string, number>): number {
  if (!categories.length) return UNRATED_PREFERENCE / 4;
  const r = categories.map((c) => ratingOf(prefs, c));
  const max = Math.max(...r);
  const mean = r.reduce((s, v) => s + v, 0) / r.length;
  return (0.5 * max + 0.5 * mean) / 4;
}

/** The effective price tier (1..4) of an activity at a given place. */
export function effectivePrice(costLevel: number, place: PlaceOption): number {
  return clamp(place.priceLevel ?? costLevel, 1, 4); // Google's 0 ("free") shows as $
}

export function budgetPenalty(price: number, budgetLevel: number | null): number {
  if (budgetLevel == null) return 0;
  const over = Math.max(0, price - budgetLevel);
  return BUDGET_PENALTY_PER_SQ_LEVEL * over * over;
}

/**
 * Whether a "not for me" activity may be shown anyway: the user has shown real appetite for
 * one of its categories (net likes, e.g. two likes or more) despite the 0 rating elsewhere.
 */
export function zeroFilterOverride(c: Candidate, a: Affinities): boolean {
  return c.categories.some((cat) => (a.byCategory.get(cat) ?? 0) >= ZERO_OVERRIDE_AFFINITY);
}

export function isBlockedByZeroRating(c: Candidate, prefs: Record<string, number>, a: Affinities): boolean {
  if (!c.categories.length) return false;
  const allZero = c.categories.every((cat) => prefs[cat] === 0);
  return allZero && !zeroFilterOverride(c, a);
}

// --- Ranking -----------------------------------------------------------------------------

export interface ScoreParts {
  preference: number;
  quality: number;
  proximity: number;
  learned: number;
  trending: number;
  budgetPenalty: number;
}

export interface Ranked {
  candidate: Candidate;
  /** The specific business shown on the card. */
  place: PlaceOption;
  distanceKm: number;
  /** Effective price tier 1..4 at that business. */
  price: number;
  score: number;
  parts: ScoreParts;
}

export interface RankOptions {
  weights?: Partial<Weights>;
  maxDistanceKm?: number;
}

/**
 * Pick the business to feature for this user: good reviews, but close. (An activity might have
 * a 4.8 place 30 km away and a 4.6 place 2 km away; the closer one is the better card.)
 */
export function pickPlace(c: Candidate, user: UserInput, maxKm: number): { place: PlaceOption; distanceKm: number } | null {
  let best: { place: PlaceOption; distanceKm: number; s: number } | null = null;
  for (const place of c.places) {
    const d = haversineKm(user, place);
    if (d > maxKm) continue;
    const s = 0.6 * qualityScore(place.adjustedRating) + 0.4 * proximityScore(d, maxKm);
    if (!best || s > best.s || (s === best.s && place.placeId < best.place.placeId)) best = { place, distanceKm: d, s };
  }
  return best && { place: best.place, distanceKm: best.distanceKm };
}

export function rank(candidates: Candidate[], user: UserInput, signals: Signal[] = [], opts: RankOptions = {}): Ranked[] {
  const w = { ...DEFAULT_WEIGHTS, ...opts.weights };
  const maxKm = opts.maxDistanceKm ?? DEFAULT_MAX_DISTANCE_KM;
  const affinities = learnedAffinities(signals);
  const out: Ranked[] = [];

  for (const c of candidates) {
    if (isBlockedByZeroRating(c, user.preferences, affinities)) continue;
    const picked = pickPlace(c, user, maxKm);
    if (!picked) continue; // nothing in range

    const price = effectivePrice(c.costLevel, picked.place);
    const parts: ScoreParts = {
      preference: preferenceScore(c.categories, user.preferences),
      quality: qualityScore(c.adjustedRating),
      proximity: proximityScore(picked.distanceKm, maxKm),
      learned: learnedScore(c, affinities),
      trending: c.trending ? 1 : 0,
      budgetPenalty: budgetPenalty(price, user.budgetLevel),
    };
    const score =
      w.preference * parts.preference +
      w.quality * parts.quality +
      w.distance * parts.proximity +
      w.learned * parts.learned +
      w.trending * parts.trending -
      parts.budgetPenalty;
    out.push({ candidate: c, place: picked.place, distanceKm: picked.distanceKm, price, score, parts });
  }

  // Highest score first; ties break on activity id so the order never shuffles between requests.
  return out.sort((a, b) => b.score - a.score || a.candidate.activityId - b.candidate.activityId);
}
