import type { PlaceDetails, PlacesClient, RawPlace, SearchRequest } from './types.ts';

const BASE = 'https://places.googleapis.com/v1';

// Fields requested from Text Search. This is used only to screen listings during ingestion
// (rating and review count are looked at and thrown away, never stored). Rating fields put the
// search in the Enterprise billing tier; nothing here is saved except the id and coordinates.
export const SEARCH_FIELD_MASK = [
  'places.id',
  'places.displayName',
  'places.location',
  'places.rating',
  'places.userRatingCount',
  'places.businessStatus',
  'places.types',
].join(',');

// Fields requested live for a card. Without ratings every field is in the cheaper Pro tier.
export const DETAILS_FIELDS_BASIC = ['id', 'displayName', 'formattedAddress'];
export const DETAILS_FIELDS_RATINGS = [...DETAILS_FIELDS_BASIC, 'rating', 'userRatingCount', 'websiteUri'];

const PLACE_ID_RE = /^[\w-]{1,300}$/;

export class PlacesApiError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

interface GooglePlace {
  id?: string;
  displayName?: { text?: string };
  formattedAddress?: string;
  location?: { latitude?: number; longitude?: number };
  rating?: number;
  userRatingCount?: number;
  businessStatus?: string;
  types?: string[];
  websiteUri?: string;
}

export function parseGooglePlace(p: GooglePlace): RawPlace | null {
  const lat = p.location?.latitude;
  const lng = p.location?.longitude;
  const name = p.displayName?.text;
  if (!p.id || !name || typeof lat !== 'number' || typeof lng !== 'number') return null;
  return {
    googlePlaceId: p.id,
    name,
    latitude: lat,
    longitude: lng,
    rating: typeof p.rating === 'number' ? p.rating : null,
    reviewCount: p.userRatingCount ?? 0,
    businessStatus: p.businessStatus ?? null,
    types: Array.isArray(p.types) ? p.types.filter((t) => typeof t === 'string') : [],
  };
}

export function parseGoogleDetails(p: GooglePlace): PlaceDetails | null {
  const name = p.displayName?.text;
  if (!name) return null;
  return {
    name,
    address: p.formattedAddress ?? null,
    rating: typeof p.rating === 'number' ? p.rating : null,
    reviewCount: p.userRatingCount ?? 0,
    websiteUrl: p.websiteUri && /^https?:\/\//i.test(p.websiteUri) ? p.websiteUri : null,
  };
}

/** Talks to Places API (New). The key travels only in a request header from this server. */
export class GooglePlacesClient implements PlacesClient {
  #apiKey: string;
  #fetch: typeof fetch;

  constructor(apiKey: string, fetchImpl: typeof fetch = fetch) {
    this.#apiKey = apiKey;
    this.#fetch = fetchImpl;
  }

  async searchText(req: SearchRequest): Promise<RawPlace[]> {
    const res = await this.#fetch(`${BASE}/places:searchText`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Goog-Api-Key': this.#apiKey,
        'X-Goog-FieldMask': SEARCH_FIELD_MASK,
      },
      body: JSON.stringify({
        textQuery: req.query,
        pageSize: 20,
        locationBias: {
          circle: {
            center: { latitude: req.latitude, longitude: req.longitude },
            radius: Math.min(50_000, req.radiusM), // the API's maximum
          },
        },
      }),
    });
    const body = (await res.json().catch(() => ({}))) as { places?: GooglePlace[]; error?: { message?: string } };
    if (!res.ok) throw new PlacesApiError(res.status, body.error?.message ?? `Places API error ${res.status}`);
    return (body.places ?? []).map(parseGooglePlace).filter((p): p is RawPlace => p !== null);
  }

  async getDetails(googlePlaceId: string, opts: { ratings: boolean }): Promise<PlaceDetails | null> {
    if (!PLACE_ID_RE.test(googlePlaceId)) throw new PlacesApiError(400, 'Invalid place id');
    const fields = (opts.ratings ? DETAILS_FIELDS_RATINGS : DETAILS_FIELDS_BASIC).join(',');
    const res = await this.#fetch(`${BASE}/places/${encodeURIComponent(googlePlaceId)}`, {
      headers: { 'X-Goog-Api-Key': this.#apiKey, 'X-Goog-FieldMask': fields },
    });
    if (res.status === 404) return null;
    const body = (await res.json().catch(() => ({}))) as GooglePlace & { error?: { message?: string } };
    if (!res.ok) throw new PlacesApiError(res.status, body.error?.message ?? `Places API error ${res.status}`);
    return parseGoogleDetails(body);
  }
}
