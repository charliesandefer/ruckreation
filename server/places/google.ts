import type { PhotoResult, PlacesClient, RawPlace, SearchRequest } from './types.ts';

const BASE = 'https://places.googleapis.com/v1';

// Fields requested from Text Search. Billing is per request at the highest tier among the
// fields asked for; rating / userRatingCount / priceLevel put every search in the Enterprise
// tier. websiteUri is in that same tier, so it costs nothing extra. We avoid the Atmosphere
// fields (editorialSummary, reviews), which cost more.
export const SEARCH_FIELD_MASK = [
  'places.id',
  'places.displayName',
  'places.formattedAddress',
  'places.location',
  'places.rating',
  'places.userRatingCount',
  'places.priceLevel',
  'places.types',
  'places.businessStatus',
  'places.photos',
  'places.websiteUri',
].join(',');

const PRICE_LEVELS: Record<string, number> = {
  PRICE_LEVEL_FREE: 0,
  PRICE_LEVEL_INEXPENSIVE: 1,
  PRICE_LEVEL_MODERATE: 2,
  PRICE_LEVEL_EXPENSIVE: 3,
  PRICE_LEVEL_VERY_EXPENSIVE: 4,
};

const PHOTO_NAME_RE = /^places\/[\w-]+\/photos\/[\w-]+$/;
const MAX_PHOTO_BYTES = 5 * 1024 * 1024;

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
  priceLevel?: string;
  types?: string[];
  businessStatus?: string;
  photos?: { name?: string }[];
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
    address: p.formattedAddress ?? null,
    latitude: lat,
    longitude: lng,
    rating: typeof p.rating === 'number' ? p.rating : null,
    reviewCount: p.userRatingCount ?? 0,
    priceLevel: p.priceLevel !== undefined && p.priceLevel in PRICE_LEVELS ? PRICE_LEVELS[p.priceLevel] : null,
    photoName: p.photos?.[0]?.name ?? null,
    websiteUrl: p.websiteUri && /^https?:\/\//i.test(p.websiteUri) ? p.websiteUri : null,
    types: p.types ?? [],
    businessStatus: p.businessStatus ?? null,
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

  async getPhoto(photoName: string, maxWidthPx: number): Promise<PhotoResult> {
    if (!PHOTO_NAME_RE.test(photoName)) throw new PlacesApiError(400, 'Invalid photo reference');
    // skipHttpRedirect makes Google answer with the image URL instead of redirecting, so the
    // API key header is never forwarded to a CDN host. Only this first call is billed.
    const meta = await this.#fetch(`${BASE}/${photoName}/media?maxWidthPx=${maxWidthPx}&skipHttpRedirect=true`, {
      headers: { 'X-Goog-Api-Key': this.#apiKey },
    });
    const info = (await meta.json().catch(() => ({}))) as { photoUri?: string; error?: { message?: string } };
    if (!meta.ok || !info.photoUri) throw new PlacesApiError(meta.status || 502, info.error?.message ?? 'No photo available');
    if (!info.photoUri.startsWith('https://')) throw new PlacesApiError(502, 'Unexpected photo location');

    const img = await this.#fetch(info.photoUri);
    const contentType = img.headers.get('content-type') ?? '';
    if (!img.ok || !contentType.startsWith('image/')) throw new PlacesApiError(502, 'Photo download failed');
    const bytes = Buffer.from(await img.arrayBuffer());
    if (bytes.length > MAX_PHOTO_BYTES) throw new PlacesApiError(502, 'Photo too large');
    return { bytes, contentType };
  }
}
