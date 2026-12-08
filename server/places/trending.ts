/**
 * "Trending" = an activity's top businesses are gaining reviews notably faster than the
 * median activity in the same city. Deliberately approximate: it compares relative review
 * growth per day between the latest cached snapshot and one roughly a week old.
 */
const DAY_MS = 86_400_000;

export const LOOKBACK_DAYS = 7; // ideal baseline age
export const MIN_BASELINE_DAYS = 1.5; // too-fresh snapshots say nothing about growth
export const TREND_RATIO = 1.5; // must grow at least this many times the city median...
export const MIN_NEW_REVIEWS = 5; // ...and by at least this many reviews in absolute terms
export const MIN_ACTIVITIES_FOR_MEDIAN = 5;
const MEDIAN_FLOOR = 0.0003; // per day; stops a ~0 median from making everything "trending"

export interface Snapshot {
  takenAt: string;
  reviewCount: number;
}

/** Choose the baseline: among snapshots at least MIN_BASELINE_DAYS old, the one closest to LOOKBACK_DAYS. */
export function pickBaseline(snapshots: Snapshot[], now: Date): (Snapshot & { days: number }) | null {
  let best: (Snapshot & { days: number }) | null = null;
  for (const s of snapshots) {
    const days = (now.getTime() - new Date(s.takenAt).getTime()) / DAY_MS;
    if (days < MIN_BASELINE_DAYS) continue;
    if (!best || Math.abs(days - LOOKBACK_DAYS) < Math.abs(best.days - LOOKBACK_DAYS)) best = { ...s, days };
  }
  return best;
}

export interface PlaceHistory {
  current: number;
  snapshots: Snapshot[];
}

export interface Growth {
  delta: number;
  /** Relative growth per day: new reviews / prior reviews / days. */
  rate: number;
}

/** Aggregate growth across an activity's top places; null if no place has a usable baseline. */
export function activityGrowth(places: PlaceHistory[], now: Date): Growth | null {
  let delta = 0;
  let base = 0;
  let weightedDays = 0;
  let used = 0;
  for (const p of places) {
    const b = pickBaseline(p.snapshots, now);
    if (!b) continue;
    delta += Math.max(0, p.current - b.reviewCount);
    base += b.reviewCount;
    weightedDays += b.days * Math.max(1, b.reviewCount);
    used++;
  }
  if (!used) return null;
  const days = weightedDays / Math.max(1, base) || LOOKBACK_DAYS;
  return { delta, rate: delta / Math.max(base, 10) / days };
}

export function median(values: number[]): number {
  if (!values.length) return 0;
  const s = [...values].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
}

export interface TrendResult {
  trending: boolean;
  ratio: number | null;
}

/** Compare each activity's growth with the city median. Activities without data are never trending. */
export function markTrending<K>(growth: Map<K, Growth | null>): Map<K, TrendResult> {
  const rates = [...growth.values()].filter((g): g is Growth => g != null).map((g) => g.rate);
  const med = Math.max(median(rates), MEDIAN_FLOOR);
  const enough = rates.length >= MIN_ACTIVITIES_FOR_MEDIAN;
  const out = new Map<K, TrendResult>();
  for (const [key, g] of growth) {
    if (!g || !enough) {
      out.set(key, { trending: false, ratio: g ? g.rate / med : null });
      continue;
    }
    const ratio = g.rate / med;
    out.set(key, { trending: ratio >= TREND_RATIO && g.delta >= MIN_NEW_REVIEWS, ratio });
  }
  return out;
}
