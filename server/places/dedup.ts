import { haversineKm } from '../geo.ts';
import type { RawPlace } from './types.ts';

/** Same business listed twice (e.g. a duplicate Google listing) if names match and they're this close. */
export const DUPLICATE_RADIUS_KM = 0.1;

export function normalizeName(name: string): string {
  return name
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/[^a-z0-9 ]/g, ' ')
    .replace(/^(the|a) /, '')
    .replace(/\s+/g, ' ')
    .trim();
}

const better = (a: RawPlace, b: RawPlace) => (b.reviewCount > a.reviewCount ? b : a);

/**
 * Collapse repeats into one listing each:
 *  1. identical Google place id (the same place found by several searches), and
 *  2. same normalized name within ~100 m (duplicate listings).
 * The listing with the higher review count wins; ties keep the first seen.
 *
 * `canonicalId` maps every input id to the id of the listing that survived, so callers can
 * re-point per-search result lists at the survivor.
 */
export function dedupePlaces(input: RawPlace[]): { unique: RawPlace[]; canonicalId: Map<string, string> } {
  const unique: RawPlace[] = [];
  const canonicalId = new Map<string, string>();
  const byId = new Map<string, number>(); // google id -> index in `unique`

  for (const place of input) {
    let idx = byId.get(place.googlePlaceId);
    if (idx === undefined) {
      const key = normalizeName(place.name);
      idx = unique.findIndex((u) => normalizeName(u.name) === key && haversineKm(u, place) <= DUPLICATE_RADIUS_KM);
    }
    if (idx === -1 || idx === undefined) {
      byId.set(place.googlePlaceId, unique.length);
      unique.push(place);
      continue;
    }
    byId.set(place.googlePlaceId, idx);
    unique[idx] = better(unique[idx], place);
  }

  // Resolve ids last, once winners are final.
  const winnerByIndex = unique.map((u) => u.googlePlaceId);
  for (const [id, idx] of byId) canonicalId.set(id, winnerByIndex[idx]);
  return { unique, canonicalId };
}
