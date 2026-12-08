import { haversineKm } from '../geo.ts';
import { transaction, type DB } from '../db.ts';
import { getAreaById, type Area } from './areas.ts';
import { dedupePlaces } from './dedup.ts';
import { rateActivity } from './rating.ts';
import { QuotaError, type PlacesService } from './service.ts';
import { resolveSearchTerm } from './terms.ts';
import { activityGrowth, markTrending, type Growth } from './trending.ts';
import type { RawPlace } from './types.ts';

const DAY_MS = 86_400_000;
export const RETRY_COOLDOWN_MS = 15 * 60 * 1000;

export interface IngestResult {
  areaKey: string;
  skipped: boolean;
  templatesOk: number;
  templatesFailed: number;
  placesStored: number;
  activities: number;
  errors: string[];
}

interface TemplateRow {
  id: string;
  search_term: string;
}

const isOperating = (p: RawPlace) => p.businessStatus === null || p.businessStatus === 'OPERATIONAL';

/**
 * Fetch, clean and store one area's data: one Text Search per active catalog template,
 * then de-duplicate, rate, snapshot and (re)compute trending. Templates whose search fails
 * keep their previous data. Safe to call repeatedly; concurrent calls for an area are ignored.
 */
export async function ingestArea(svc: PlacesService, areaId: number, concurrency = 4): Promise<IngestResult> {
  const { db } = svc;
  const area = getAreaById(db, areaId);
  if (!area) throw new Error(`Unknown area ${areaId}`);
  const base: IngestResult = {
    areaKey: area.key,
    skipped: false,
    templatesOk: 0,
    templatesFailed: 0,
    placesStored: 0,
    activities: 0,
    errors: [],
  };
  if (!svc.available || svc.inFlight.has(areaId)) return { ...base, skipped: true };

  svc.inFlight.add(areaId);
  const now = svc.now();
  const nowIso = now.toISOString();
  db.prepare("UPDATE areas SET refresh_status = 'refreshing', last_attempt_at = ? WHERE id = ?").run(nowIso, areaId);

  const result = base;
  try {
    const templates = db
      .prepare('SELECT id, search_term FROM activity_templates WHERE active = 1 ORDER BY sort_order')
      .all() as unknown as TemplateRow[];

    // 1. Search, a few templates at a time. A quota stop ends the run; other errors skip a template.
    const found = new Map<string, RawPlace[]>();
    let quotaHit = false;
    let next = 0;
    const worker = async () => {
      while (!quotaHit) {
        const t = templates[next++];
        if (!t) return;
        try {
          const term = resolveSearchTerm(t.search_term, area.key);
          const places = await svc.searchText({
            query: `${term} in ${area.name}, ${area.state}`,
            latitude: area.latitude,
            longitude: area.longitude,
            radiusM: area.searchRadiusM,
          });
          found.set(t.id, places);
        } catch (err) {
          if (err instanceof QuotaError) quotaHit = true;
          result.templatesFailed++;
          result.errors.push(`${t.id}: ${(err as Error).message}`);
        }
      }
    };
    await Promise.all(Array.from({ length: Math.min(concurrency, templates.length) }, worker));
    // Templates never attempted because of a quota stop count as failed too.
    result.templatesFailed = templates.length - found.size;
    result.templatesOk = found.size;

    // 2. Clean: operating, rated, inside the search radius; then collapse duplicates across everything found.
    const center = { latitude: area.latitude, longitude: area.longitude };
    const eligible = (p: RawPlace) =>
      isOperating(p) && p.rating !== null && p.reviewCount > 0 && haversineKm(center, p) <= area.searchRadiusM / 1000;
    const all = [...found.values()].flat().filter(eligible);
    const { unique, canonicalId } = dedupePlaces(all);
    const uniqueById = new Map(unique.map((p) => [p.googlePlaceId, p]));

    // 3. Write everything for this area in one transaction.
    transaction(db, () => {
      const placeRowId = new Map<string, number>();
      const upsertPlace = db.prepare(
        `INSERT INTO places (google_place_id, name, address, latitude, longitude, rating, review_count, price_level, photo_name, website_url, types, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(google_place_id) DO UPDATE SET name = excluded.name, address = excluded.address,
           latitude = excluded.latitude, longitude = excluded.longitude, rating = excluded.rating,
           review_count = excluded.review_count, price_level = excluded.price_level,
           photo_name = excluded.photo_name, website_url = excluded.website_url,
           types = excluded.types, updated_at = excluded.updated_at
         RETURNING id`,
      );
      const snapshot = db.prepare(
        'INSERT OR IGNORE INTO place_snapshots (place_id, taken_at, rating, review_count) VALUES (?, ?, ?, ?)',
      );
      for (const p of unique) {
        const row = upsertPlace.get(
          p.googlePlaceId,
          p.name,
          p.address,
          p.latitude,
          p.longitude,
          p.rating,
          p.reviewCount,
          p.priceLevel,
          p.photoName,
          p.websiteUrl,
          JSON.stringify(p.types),
          nowIso,
        ) as { id: number };
        placeRowId.set(p.googlePlaceId, row.id);
        snapshot.run(row.id, nowIso, p.rating, p.reviewCount);
      }
      result.placesStored = unique.length;

      const upsertActivity = db.prepare(
        `INSERT INTO activities (area_id, template_id, adjusted_rating, review_total, place_count, active, computed_at)
         VALUES (?, ?, ?, ?, ?, 1, ?)
         ON CONFLICT(area_id, template_id) DO UPDATE SET adjusted_rating = excluded.adjusted_rating,
           review_total = excluded.review_total, place_count = excluded.place_count, active = 1,
           computed_at = excluded.computed_at
         RETURNING id`,
      );
      for (const [templateId, places] of found) {
        // Point this template's results at surviving listings; drop repeats and ineligible ones.
        const seen = new Set<string>();
        const list: (RawPlace & { rating: number })[] = [];
        for (const p of places) {
          const winner = canonicalId.get(p.googlePlaceId);
          if (!winner || seen.has(winner)) continue;
          seen.add(winner);
          const u = uniqueById.get(winner)!;
          list.push(u as RawPlace & { rating: number });
        }
        const { rating, kept, reviewTotal } = rateActivity(list.map((p) => ({ ...p, rating: p.rating, reviewCount: p.reviewCount })));
        if (!kept.length) {
          db.prepare('UPDATE activities SET active = 0, computed_at = ? WHERE area_id = ? AND template_id = ?').run(
            nowIso,
            areaId,
            templateId,
          );
          continue;
        }
        const act = upsertActivity.get(areaId, templateId, rating, reviewTotal, list.length, nowIso) as { id: number };
        db.prepare('DELETE FROM activity_places WHERE activity_id = ?').run(act.id);
        const link = db.prepare(
          'INSERT INTO activity_places (activity_id, place_id, position, adjusted_rating) VALUES (?, ?, ?, ?)',
        );
        kept.forEach((k, i) => link.run(act.id, placeRowId.get(k.place.googlePlaceId)!, i, k.adjusted));
      }
    });

    // 4. Trending, from the snapshot history.
    updateTrending(db, areaId, now);
    purgeStalePlaces(db, now, svc.config.retentionDays);

    const count = db.prepare('SELECT COUNT(*) AS n FROM activities WHERE area_id = ? AND active = 1').get(areaId) as { n: number };
    result.activities = count.n;
    const clean = result.templatesFailed === 0;
    if (count.n > 0) {
      db.prepare(
        `UPDATE areas SET refresh_status = 'ready', last_refreshed_at = CASE WHEN ? THEN ? ELSE last_refreshed_at END,
           last_error = ? WHERE id = ?`,
      ).run(clean ? 1 : 0, nowIso, clean ? null : result.errors[0] ?? 'Some searches failed', areaId);
    } else {
      db.prepare("UPDATE areas SET refresh_status = 'failed', last_error = ? WHERE id = ?").run(
        result.errors[0] ?? 'No places found for this area',
        areaId,
      );
    }
    return result;
  } catch (err) {
    db.prepare("UPDATE areas SET refresh_status = 'failed', last_error = ? WHERE id = ?").run((err as Error).message, areaId);
    result.errors.push((err as Error).message);
    return result;
  } finally {
    svc.inFlight.delete(areaId);
  }
}

/** Recompute `trending` for every active activity in an area from cached snapshots. */
export function updateTrending(db: DB, areaId: number, now: Date) {
  const activities = db.prepare('SELECT id FROM activities WHERE area_id = ? AND active = 1').all(areaId) as { id: number }[];
  const placesOf = db.prepare(
    `SELECT p.id, p.review_count FROM activity_places ap JOIN places p ON p.id = ap.place_id WHERE ap.activity_id = ?`,
  );
  const snapshotsOf = db.prepare('SELECT taken_at, review_count FROM place_snapshots WHERE place_id = ?');

  const growth = new Map<number, Growth | null>();
  for (const a of activities) {
    const places = (placesOf.all(a.id) as { id: number; review_count: number }[]).map((p) => ({
      current: p.review_count,
      snapshots: (snapshotsOf.all(p.id) as { taken_at: string; review_count: number }[]).map((s) => ({
        takenAt: s.taken_at,
        reviewCount: s.review_count,
      })),
    }));
    growth.set(a.id, activityGrowth(places, now));
  }
  const result = markTrending(growth);
  const update = db.prepare('UPDATE activities SET trending = ?, trend_ratio = ? WHERE id = ?');
  transaction(db, () => {
    for (const [id, r] of result) update.run(r.trending ? 1 : 0, r.ratio, id);
  });
}

/**
 * Google only lets coordinates be cached for 30 days, so anything not refreshed within the
 * retention window is deleted (snapshots cascade). Activities left with no places go inactive.
 */
export function purgeStalePlaces(db: DB, now: Date, retentionDays: number) {
  const cutoff = new Date(now.getTime() - retentionDays * DAY_MS).toISOString();
  transaction(db, () => {
    db.prepare('DELETE FROM places WHERE updated_at < ?').run(cutoff);
    db.exec(
      `UPDATE activities SET active = 0
       WHERE active = 1 AND NOT EXISTS (SELECT 1 FROM activity_places ap WHERE ap.activity_id = activities.id)`,
    );
  });
}

/** Areas due for a scheduled refresh: used recently, but not refreshed within the interval. */
export function dueAreas(svc: PlacesService): Area[] {
  const now = svc.now().getTime();
  const staleBefore = new Date(now - svc.config.refreshDays * DAY_MS).toISOString();
  const activeSince = new Date(now - svc.config.activeWindowDays * DAY_MS).toISOString();
  const retryAfter = new Date(now - RETRY_COOLDOWN_MS).toISOString();
  const rows = svc.db
    .prepare(
      `SELECT id FROM areas
       WHERE refresh_status != 'refreshing'
         AND last_active_at IS NOT NULL AND last_active_at >= ?
         AND (last_refreshed_at IS NULL OR last_refreshed_at < ?)
         AND (last_attempt_at IS NULL OR last_attempt_at < ?)
       ORDER BY last_active_at DESC`,
    )
    .all(activeSince, staleBefore, retryAfter) as { id: number }[];
  return rows.map((r) => getAreaById(svc.db, r.id)!);
}

/** The scheduled job: refresh every due area, one after another. */
export async function refreshDueAreas(svc: PlacesService): Promise<IngestResult[]> {
  const results: IngestResult[] = [];
  for (const area of dueAreas(svc)) results.push(await ingestArea(svc, area.id));
  purgeStalePlaces(svc.db, svc.now(), svc.config.retentionDays);
  return results;
}

export function startScheduler(svc: PlacesService, intervalMs = 60 * 60 * 1000): () => void {
  const run = () =>
    refreshDueAreas(svc).then(
      (rs) => rs.length && console.log(`[places] refreshed ${rs.map((r) => `${r.areaKey} (${r.templatesOk} ok)`).join(', ')}`),
      (err) => console.error('[places] scheduled refresh failed', err),
    );
  const first = setTimeout(run, 30_000);
  const timer = setInterval(run, intervalMs);
  first.unref();
  timer.unref();
  return () => {
    clearTimeout(first);
    clearInterval(timer);
  };
}

export type EnsureResult =
  | { status: 'ready' }
  | { status: 'preparing' }
  | { status: 'unavailable'; reason: 'no-provider' | 'capacity' | 'failed' };

/**
 * Called when a user's feed needs an area. If it has data, fine. If not, start a one-off
 * background ingestion (subject to a daily cap on brand-new areas) and tell the client to wait.
 */
export function ensureAreaData(svc: PlacesService, area: Area): EnsureResult {
  const { db } = svc;
  const has = db.prepare('SELECT 1 FROM activities WHERE area_id = ? AND active = 1 LIMIT 1').get(area.id);
  if (has) return { status: 'ready' };
  if (!svc.available) return { status: 'unavailable', reason: 'no-provider' };
  if (svc.inFlight.has(area.id) || area.refreshStatus === 'refreshing') return { status: 'preparing' };

  const now = svc.now().getTime();
  if (area.lastAttemptAt && now - new Date(area.lastAttemptAt).getTime() < RETRY_COOLDOWN_MS && area.refreshStatus === 'failed') {
    return { status: 'unavailable', reason: 'failed' };
  }
  if (svc.usage('new_area', svc.day()) >= svc.config.maxNewAreasPerDay) {
    return { status: 'unavailable', reason: 'capacity' };
  }
  svc.bump('new_area', svc.day());
  void ingestArea(svc, area.id).catch((err) => console.error('[places] ingestion crashed', err));
  return { status: 'preparing' };
}
