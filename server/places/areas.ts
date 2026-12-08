import type { CityResult } from '../../shared/constants.ts';
import { slugify } from '../catalog.ts';
import { nearestCity } from '../cities.ts';
import type { DB } from '../db.ts';

export interface Area {
  id: number;
  key: string;
  name: string;
  state: string;
  latitude: number;
  longitude: number;
  searchRadiusM: number;
  refreshStatus: 'pending' | 'refreshing' | 'ready' | 'failed';
  lastAttemptAt: string | null;
  lastRefreshedAt: string | null;
  lastActiveAt: string | null;
  lastError: string | null;
}

interface AreaRow {
  id: number;
  key: string;
  name: string;
  state: string;
  latitude: number;
  longitude: number;
  search_radius_m: number;
  refresh_status: Area['refreshStatus'];
  last_attempt_at: string | null;
  last_refreshed_at: string | null;
  last_active_at: string | null;
  last_error: string | null;
}

const toArea = (r: AreaRow): Area => ({
  id: r.id,
  key: r.key,
  name: r.name,
  state: r.state,
  latitude: r.latitude,
  longitude: r.longitude,
  searchRadiusM: r.search_radius_m,
  refreshStatus: r.refresh_status,
  lastAttemptAt: r.last_attempt_at,
  lastRefreshedAt: r.last_refreshed_at,
  lastActiveAt: r.last_active_at,
  lastError: r.last_error,
});

export const areaKey = (c: { name: string; state: string }) => slugify(`${c.name}-${c.state}`);

export function getAreaById(db: DB, id: number): Area | null {
  const r = db.prepare('SELECT * FROM areas WHERE id = ?').get(id) as AreaRow | undefined;
  return r ? toArea(r) : null;
}

export function getAreaByKey(db: DB, key: string): Area | null {
  const r = db.prepare('SELECT * FROM areas WHERE key = ?').get(key) as AreaRow | undefined;
  return r ? toArea(r) : null;
}

/** Find or create the area for a city. Creating one does not fetch anything. */
export function upsertArea(db: DB, city: CityResult, searchRadiusM: number): Area {
  const key = areaKey(city);
  db.prepare(
    `INSERT INTO areas (key, name, state, latitude, longitude, search_radius_m) VALUES (?, ?, ?, ?, ?, ?)
     ON CONFLICT(key) DO NOTHING`,
  ).run(key, city.name, city.state, city.latitude, city.longitude, searchRadiusM);
  return getAreaByKey(db, key)!;
}

/** The area that should serve a user at these coordinates (typed city or live device position). */
export function areaForLocation(db: DB, latitude: number, longitude: number, searchRadiusM: number): Area {
  return upsertArea(db, nearestCity(latitude, longitude), searchRadiusM);
}

export function touchAreaActive(db: DB, areaId: number, now: Date, throttleMs = 60 * 60 * 1000) {
  db.prepare(
    `UPDATE areas SET last_active_at = ? WHERE id = ? AND (last_active_at IS NULL OR last_active_at < ?)`,
  ).run(now.toISOString(), areaId, new Date(now.getTime() - throttleMs).toISOString());
}
