import { createHash } from 'node:crypto';
import type { PlaceDetails, PlacesClient, RawPlace, SearchRequest } from './types.ts';

// DEV AND TEST ONLY (PLACES_PROVIDER=fake). Invents businesses that are obviously not real
// ("Demo ..."), deterministically from the query, so the whole app can run with no Google key.

const SUFFIXES = ['Riverside', 'Downtown', 'Old Town', 'Northside', 'Lakeview', 'Heights', 'Eastside', 'Central'];

const hash = (s: string) => createHash('sha256').update(s).digest().readUInt32BE(0);
const titleCase = (s: string) => s.replace(/\b[a-z]/g, (c) => c.toUpperCase());
const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '') || 'place';

// The fake keeps nothing in memory: everything about a business is recoverable from its id
// (`fake-<hex>-<suffix index>-<term slug>`), exactly as the real client would look it up live.
/** Rating and review count, a fixed function of the id so search and details always agree. */
const facts = (id: string) => {
  const h = hash(id.replace(/-dup$/, ''));
  return {
    rating: Math.round((3.7 + ((h >>> 5) % 120) / 100) * 10) / 10,
    reviewCount: [3, 12, 48, 130, 420, 1100, 3200][(h >>> 9) % 7],
  };
};
const ID_RE = /^fake-([0-9a-f]+)-(\d+)-([a-z0-9_]+?)(-dup)?$/;

export class FakePlacesClient implements PlacesClient {
  async searchText(req: SearchRequest): Promise<RawPlace[]> {
    const term = req.query.split(' in ')[0];
    const seed = hash(req.query);
    const count = 6 + (seed % 7);
    const out: RawPlace[] = [];
    for (let i = 0; i < count; i++) {
      const h = hash(`${req.query}#${i}`);
      const angle = ((h % 3600) / 3600) * 2 * Math.PI;
      const distM = ((h >>> 12) % 1000) / 1000 * req.radiusM * 0.8;
      const dLat = (Math.cos(angle) * distM) / 111_320;
      const dLng = (Math.sin(angle) * distM) / (111_320 * Math.cos((req.latitude * Math.PI) / 180));
      const hex = hash(`${req.query}|${i}`).toString(16);
      const id = `fake-${hex}-${(seed + i) % SUFFIXES.length}-${slug(term)}`;
      out.push({
        googlePlaceId: id,
        name: `Demo ${titleCase(term)} · ${SUFFIXES[(seed + i) % SUFFIXES.length]}`,
        latitude: req.latitude + dLat,
        longitude: req.longitude + dLng,
        ...facts(id),
        businessStatus: 'OPERATIONAL',
        types: [],
      });
    }
    // A duplicate listing of the first business, to exercise de-duplication.
    const first = out[0];
    out.push({ ...first, googlePlaceId: `${first.googlePlaceId}-dup`, latitude: first.latitude + 0.00002, reviewCount: 2 });
    return out;
  }

  async getDetails(googlePlaceId: string, opts: { ratings: boolean }): Promise<PlaceDetails | null> {
    const m = ID_RE.exec(googlePlaceId);
    if (!m) return null;
    const h = hash(googlePlaceId.replace(/-dup$/, ''));
    const { rating, reviewCount } = facts(googlePlaceId);
    const term = m[3].replace(/_/g, ' ');
    return {
      name: `Demo ${titleCase(term)} · ${SUFFIXES[Number(m[2]) % SUFFIXES.length]}`,
      address: `${100 + (h % 900)} Demo St, Demoville, USA`,
      rating: opts.ratings ? rating : null,
      reviewCount: opts.ratings ? reviewCount : 0,
      websiteUrl: opts.ratings && h % 3 !== 0 ? `https://example.com/demo-business/${h.toString(16)}` : null,
    };
  }
}
