export interface PlacesConfig {
  provider: 'google' | 'fake';
  apiKey: string | null;
  /** Days between refreshes of an area that has had recent users. */
  refreshDays: number;
  /** Only areas with a user in the last N days are refreshed on schedule. */
  activeWindowDays: number;
  searchRadiusM: number;
  /** Hard stops on billed Google requests per calendar month (UTC). */
  monthlySearchCap: number;
  /** Hard stop on live place-details lookups per calendar month: each card view can cost one. */
  monthlyDetailsCap: number;
  /** Fetch Google's rating and website with each card. Off keeps lookups in the cheaper tier. */
  detailsRatings: boolean;
  /** Businesses looked up live on an activity's detail page (one billed lookup each). */
  detailPlaces: number;
  /** Brand-new areas a first-time visitor may trigger per day (stops signup spam from burning quota). */
  maxNewAreasPerDay: number;
  /** Listings need at least this many Google reviews to count as a real business for an activity. */
  minReviews: number;
  /** Listings rated below this don't count. */
  minRating: number;
  /** A business reported as "not this activity" by this many different people is hidden for everyone. */
  hideAfterReports: number;
  /** Delete places not seen in this many days (Google caps how long coordinates may be cached). */
  retentionDays: number;
  schedulerEnabled: boolean;
  feedMaxDistanceKm: number;
}

const num = (v: string | undefined, d: number) => {
  const n = v === undefined || v === '' ? NaN : Number(v);
  return Number.isFinite(n) ? n : d;
};

export function loadPlacesConfig(env: NodeJS.ProcessEnv = process.env): PlacesConfig {
  const provider = env.PLACES_PROVIDER === 'fake' ? 'fake' : 'google';
  return {
    provider,
    apiKey: env.GOOGLE_PLACES_API_KEY?.trim() || null,
    refreshDays: num(env.PLACES_REFRESH_DAYS, 25),
    activeWindowDays: num(env.PLACES_ACTIVE_WINDOW_DAYS, 14),
    searchRadiusM: num(env.PLACES_SEARCH_RADIUS_M, 30_000),
    monthlySearchCap: num(env.PLACES_MONTHLY_SEARCH_CAP, 900),
    monthlyDetailsCap: num(env.PLACES_MONTHLY_DETAILS_CAP, 900),
    detailsRatings: env.PLACES_DETAILS_RATINGS !== 'off',
    detailPlaces: num(env.PLACES_DETAIL_PLACES, 3),
    maxNewAreasPerDay: num(env.PLACES_MAX_NEW_AREAS_PER_DAY, 3),
    minReviews: num(env.PLACES_MIN_REVIEWS, 3),
    minRating: num(env.PLACES_MIN_RATING, 3.5),
    hideAfterReports: Math.max(1, num(env.PLACE_MISMATCH_HIDE_AFTER, 2)),
    retentionDays: num(env.PLACES_RETENTION_DAYS, 30),
    schedulerEnabled: env.PLACES_SCHEDULER !== 'off',
    feedMaxDistanceKm: num(env.FEED_MAX_DISTANCE_KM, 40),
  };
}

export const DEFAULT_CONFIG: PlacesConfig = loadPlacesConfig({});
