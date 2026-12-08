import { createRequire } from 'node:module';
import type { CityResult } from '../shared/constants.ts';
import { haversineKm } from './geo.ts';

// US places from GeoNames (populated places > 1,000 people), via the `cities.json`
// package (CC BY 4.0). Loaded on first use and kept in memory (~17k rows).

interface RawCity {
  name: string;
  lat: string;
  lng: string;
  country: string;
  admin1: string;
}

interface IndexedCity extends CityResult {
  key: string;
}

const STATES = new Set(
  'AL AK AZ AR CA CO CT DE DC FL GA HI ID IL IN IA KS KY LA ME MD MA MI MN MS MO MT NE NV NH NJ NM NY NC ND OH OK OR PA PR RI SC SD TN TX UT VT VA WA WV WI WY'.split(
    ' ',
  ),
);

// The dataset has no population column, so "Austin" would otherwise list Austin, AR
// before Austin, TX. These large cities sort first among equally good matches.
const MAJOR = new Set(
  [
    'New York City|NY', 'Los Angeles|CA', 'Chicago|IL', 'Houston|TX', 'Phoenix|AZ', 'Philadelphia|PA',
    'San Antonio|TX', 'San Diego|CA', 'Dallas|TX', 'Jacksonville|FL', 'Fort Worth|TX', 'San Jose|CA',
    'Austin|TX', 'Charlotte|NC', 'Columbus|OH', 'Indianapolis|IN', 'San Francisco|CA', 'Seattle|WA',
    'Denver|CO', 'Oklahoma City|OK', 'Nashville|TN', 'Washington|DC', 'El Paso|TX', 'Las Vegas|NV',
    'Boston|MA', 'Detroit|MI', 'Portland|OR', 'Louisville|KY', 'Memphis|TN', 'Baltimore|MD',
    'Milwaukee|WI', 'Albuquerque|NM', 'Tucson|AZ', 'Fresno|CA', 'Sacramento|CA', 'Mesa|AZ',
    'Atlanta|GA', 'Kansas City|MO', 'Colorado Springs|CO', 'Omaha|NE', 'Raleigh|NC', 'Miami|FL',
    'Virginia Beach|VA', 'Long Beach|CA', 'Oakland|CA', 'Minneapolis|MN', 'Tulsa|OK', 'Bakersfield|CA',
    'Tampa|FL', 'Arlington|TX', 'Wichita|KS', 'Aurora|CO', 'New Orleans|LA', 'Cleveland|OH',
    'Honolulu|HI', 'Anaheim|CA', 'Henderson|NV', 'Orlando|FL', 'Lexington|KY', 'Stockton|CA',
    'Riverside|CA', 'Irvine|CA', 'Corpus Christi|TX', 'Newark|NJ', 'Santa Ana|CA', 'Cincinnati|OH',
    'Pittsburgh|PA', 'Saint Paul|MN', 'Greensboro|NC', 'Lincoln|NE', 'Plano|TX', 'Anchorage|AK',
    'Durham|NC', 'Jersey City|NJ', 'Chandler|AZ', 'Chula Vista|CA', 'Buffalo|NY', 'Madison|WI',
    'St. Louis|MO', 'Saint Louis|MO', 'Reno|NV', 'Boise|ID', 'Richmond|VA', 'Salt Lake City|UT',
    'Birmingham|AL', 'Spokane|WA', 'Des Moines|IA', 'Rochester|NY', 'Little Rock|AR', 'Charleston|SC',
    'Savannah|GA', 'Providence|RI', 'Knoxville|TN', 'Chattanooga|TN', 'Asheville|NC', 'Burlington|VT',
    'Portland|ME', 'Hartford|CT', 'Manchester|NH', 'Wilmington|DE', 'Jackson|MS', 'Fargo|ND',
    'Sioux Falls|SD', 'Billings|MT', 'Cheyenne|WY', 'Charleston|WV', 'San Juan|PR',
  ].map((k) => k.toLowerCase()),
);

let index: IndexedCity[] | undefined;

function getIndex(): IndexedCity[] {
  if (index) return index;
  const require = createRequire(import.meta.url);
  const raw = require('cities.json/cities.json') as RawCity[];
  const seen = new Set<string>();
  index = [];
  for (const c of raw) {
    if (c.country !== 'US' || !STATES.has(c.admin1)) continue;
    const key = normalize(c.name);
    const dedupe = `${key}|${c.admin1}`;
    if (seen.has(dedupe)) continue;
    seen.add(dedupe);
    index.push({ name: c.name, state: c.admin1, latitude: Number(c.lat), longitude: Number(c.lng), key });
  }
  return index;
}

const normalize = (s: string) =>
  s
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9 ]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

/** Search by city name; "austin, tx" or "austin tx" narrows to a state. */
export function searchCities(query: string, limit = 10): CityResult[] {
  let q = query.trim();
  let state: string | undefined;
  const m = q.match(/^(.*?)(?:,\s*|\s+)([a-z]{2})$/i);
  if (m && STATES.has(m[2].toUpperCase())) {
    q = m[1];
    state = m[2].toUpperCase();
  }
  const nq = normalize(q);
  if (nq.length < 2) return [];

  const scored: { c: IndexedCity; score: number }[] = [];
  for (const c of getIndex()) {
    if (state && c.state !== state) continue;
    let score: number;
    if (c.key === nq) score = 0;
    else if (c.key.startsWith(nq)) score = 1;
    else if (c.key.includes(` ${nq}`)) score = 2;
    else continue;
    scored.push({ c, score: score * 2 + (MAJOR.has(`${c.name}|${c.state}`.toLowerCase()) ? 0 : 1) });
  }
  scored.sort(
    (a, b) =>
      a.score - b.score ||
      a.c.key.length - b.c.key.length ||
      a.c.name.localeCompare(b.c.name) ||
      a.c.state.localeCompare(b.c.state),
  );
  return scored.slice(0, limit).map(({ c }) => ({ name: c.name, state: c.state, latitude: c.latitude, longitude: c.longitude }));
}

/** Exact lookup used when saving, so the stored coordinates always come from the dataset. */
export function findCity(name: string, state: string): CityResult | null {
  const key = normalize(name);
  const st = state.toUpperCase();
  const c = getIndex().find((x) => x.key === key && x.state === st);
  return c ? { name: c.name, state: c.state, latitude: c.latitude, longitude: c.longitude } : null;
}

/** A "major" city is one on the hand-picked large-city list above. */
export const isMajorCity = (c: { name: string; state: string }) => MAJOR.has(`${c.name}|${c.state}`.toLowerCase());

/**
 * The city whose Places data should serve a location: the nearest major city within
 * `majorWithinKm`, otherwise the nearest place of any size. Keeps one metro on one
 * set of (billed) API calls instead of one per suburb.
 */
export function nearestCity(latitude: number, longitude: number, majorWithinKm = 40): CityResult & { distanceKm: number } {
  let bestAny: (CityResult & { distanceKm: number }) | null = null;
  let bestMajor: (CityResult & { distanceKm: number }) | null = null;
  for (const c of getIndex()) {
    // Cheap reject before the trig: ~1 degree of latitude is 111 km.
    if (Math.abs(c.latitude - latitude) > 1.5 && bestAny && bestMajor) continue;
    const d = haversineKm({ latitude, longitude }, c);
    const hit = { name: c.name, state: c.state, latitude: c.latitude, longitude: c.longitude, distanceKm: d };
    if (!bestAny || d < bestAny.distanceKm) bestAny = hit;
    if (isMajorCity(c) && (!bestMajor || d < bestMajor.distanceKm)) bestMajor = hit;
  }
  if (bestMajor && bestMajor.distanceKm <= majorWithinKm) return bestMajor;
  return bestAny!;
}
