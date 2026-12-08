/**
 * Bayesian-style adjustment: pull a place's rating toward a prior in proportion to
 * how few reviews it has. A 5.0 from 3 reviews barely moves off the prior; a 4.7 from
 * 3,000 stays about where it is.
 *
 *   adjusted = (n * rating + m * prior) / (n + m)
 */
export const PRIOR_MEAN = 4.2; // roughly the average rating of local businesses on Google
export const PRIOR_WEIGHT = 50; // "worth this many reviews' worth of doubt"

export function adjustedRating(rating: number, reviewCount: number, prior = PRIOR_MEAN, weight = PRIOR_WEIGHT): number {
  const n = Math.max(0, reviewCount);
  return (n * rating + weight * prior) / (n + weight);
}

export const TOP_PLACES_KEPT = 5; // places stored per activity
export const TOP_PLACES_RATED = 3; // places averaged into the activity rating

export interface RatedPlace {
  rating: number;
  reviewCount: number;
}

/**
 * Adjust every place, keep the best few by adjusted rating (so review volume counts
 * *before* picking the top, not after), and average the top ones for the activity rating.
 */
export function rateActivity<T extends RatedPlace>(places: T[]) {
  const ranked = places
    .map((p) => ({ place: p, adjusted: adjustedRating(p.rating, p.reviewCount) }))
    .sort((a, b) => b.adjusted - a.adjusted || b.place.reviewCount - a.place.reviewCount);
  const kept = ranked.slice(0, TOP_PLACES_KEPT);
  const top = kept.slice(0, TOP_PLACES_RATED);
  const rating = top.length ? top.reduce((s, r) => s + r.adjusted, 0) / top.length : 0;
  return { rating, kept, reviewTotal: kept.reduce((s, r) => s + r.place.reviewCount, 0) };
}
