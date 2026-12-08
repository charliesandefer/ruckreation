import { createHash } from 'node:crypto';
import type { PhotoResult, PlacesClient, RawPlace, SearchRequest } from './types.ts';

// DEV AND TEST ONLY (PLACES_PROVIDER=fake). Invents businesses that are obviously not real
// ("Demo ..."), deterministically from the query, so the whole app can run with no Google key.

const SUFFIXES = ['Riverside', 'Downtown', 'Old Town', 'Northside', 'Lakeview', 'Heights', 'Eastside', 'Central'];

const hash = (s: string) => createHash('sha256').update(s).digest().readUInt32BE(0);
const titleCase = (s: string) => s.replace(/\b[a-z]/g, (c) => c.toUpperCase());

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
      out.push({
        googlePlaceId: `fake-${hash(`${req.query}|${i}`).toString(16)}`,
        name: `Demo ${titleCase(term)} · ${SUFFIXES[(seed + i) % SUFFIXES.length]}`,
        address: `${100 + (h % 900)} Demo St, ${req.query.split(' in ')[1] ?? 'Demoville'}, USA`,
        latitude: req.latitude + dLat,
        longitude: req.longitude + dLng,
        rating: Math.round((3.7 + ((h >>> 5) % 120) / 100) * 10) / 10,
        reviewCount: [3, 12, 48, 130, 420, 1100, 3200][(h >>> 9) % 7],
        priceLevel: [null, null, 1, 2, 2, 3][(h >>> 3) % 6],
        photoName: `places/fake-${h.toString(16)}/photos/p${i}`,
        websiteUrl: h % 3 === 0 ? null : `https://example.com/demo-business/${h.toString(16)}`,
        types: ['point_of_interest'],
        businessStatus: 'OPERATIONAL',
      });
    }
    // A duplicate listing of the first business, to exercise de-duplication.
    const first = out[0];
    out.push({ ...first, googlePlaceId: `${first.googlePlaceId}-dup`, latitude: first.latitude + 0.00002, reviewCount: 2 });
    return out;
  }

  async getPhoto(photoName: string): Promise<PhotoResult> {
    const hue = hash(photoName) % 360;
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 800 520"><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="hsl(${hue} 55% 55%)"/><stop offset="1" stop-color="hsl(${(hue + 50) % 360} 60% 32%)"/></linearGradient></defs><rect width="800" height="520" fill="url(#g)"/><text x="400" y="275" font-family="sans-serif" font-size="34" fill="rgb(255 255 255 / .75)" text-anchor="middle">demo photo</text></svg>`;
    return { bytes: Buffer.from(svg), contentType: 'image/svg+xml' };
  }
}
