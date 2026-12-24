/**
 * A business as returned by a Places search. Used only while an ingestion run is in memory
 * (to screen out poor or closed listings and collapse duplicates). Only `googlePlaceId` and
 * the coordinates are ever written to the database; the rest is discarded when the run ends.
 */
export interface RawPlace {
  googlePlaceId: string;
  name: string;
  latitude: number;
  longitude: number;
  rating: number | null;
  reviewCount: number;
  businessStatus: string | null;
  /** Google's place types, e.g. ['restaurant', 'bar']. Empty when the provider sent none. */
  types: string[];
}

export interface SearchRequest {
  query: string;
  latitude: number;
  longitude: number;
  radiusM: number;
}

/**
 * What a card shows about a business. Fetched live for the request that needs it and never
 * stored: not in the database, not on disk, not in a cross-request cache.
 */
export interface PlaceDetails {
  name: string;
  address: string | null;
  /** Null when Google has none, or when ratings are turned off (PLACES_DETAILS_RATINGS=off). */
  rating: number | null;
  reviewCount: number;
  /** The business's own website (http/https only). */
  websiteUrl: string | null;
}

/** The only surface the rest of the app touches Google (or the fake) through. */
export interface PlacesClient {
  searchText(req: SearchRequest): Promise<RawPlace[]>;
  /** null when Google no longer knows the place (closed, merged, removed). */
  getDetails(googlePlaceId: string, opts: { ratings: boolean }): Promise<PlaceDetails | null>;
}
