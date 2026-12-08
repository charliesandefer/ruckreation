import type { FeedCard, FeedState } from '../shared/constants.ts';
import { attendanceBar } from './social.ts';
import { CATEGORIES } from '../shared/constants.ts';
import type { DB } from './db.ts';
import { kmToMiles } from './geo.ts';
import { getProfile } from './profiles.ts';
import { areaForLocation, touchAreaActive } from './places/areas.ts';
import { ensureAreaData } from './places/ingest.ts';
import type { PlacesService } from './places/service.ts';
import { rank, type Candidate, type PlaceOption, type Ranked, type Signal } from './ranking.ts';

const CATEGORY_NAME = new Map<string, string>(CATEGORIES.map((c) => [c.slug, c.name]));

type NamedCandidate = Candidate & { name: string; blurb: string | null };

interface ActivityRow {
  id: number;
  template_id: string;
  name: string;
  blurb: string | null;
  cost_level: number;
  adjusted_rating: number;
  trending: number;
}

function categoriesByTemplate(db: DB): Map<string, string[]> {
  const cats = new Map<string, string[]>();
  const rows = db.prepare('SELECT template_id, category_slug FROM activity_template_categories').all() as {
    template_id: string;
    category_slug: string;
  }[];
  for (const r of rows) cats.set(r.template_id, [...(cats.get(r.template_id) ?? []), r.category_slug]);
  return cats;
}

/** Every active activity in the area the user hasn't already liked, passed or marked done. */
export function loadCandidates(db: DB, areaId: number, userId: number): NamedCandidate[] {
  const rows = db
    .prepare(
      `SELECT a.id, a.template_id, t.name, t.blurb, t.cost_level, a.adjusted_rating, a.trending
       FROM activities a JOIN activity_templates t ON t.id = a.template_id
       WHERE a.area_id = ? AND a.active = 1 AND t.active = 1
         AND NOT EXISTS (SELECT 1 FROM user_activity_responses r WHERE r.user_id = ? AND r.activity_id = a.id)`,
    )
    .all(areaId, userId) as unknown as ActivityRow[];

  const cats = categoriesByTemplate(db);
  const placesStmt = db.prepare(
    `SELECT p.id, p.latitude, p.longitude, ap.adjusted_rating, p.price_level
     FROM activity_places ap JOIN places p ON p.id = ap.place_id
     WHERE ap.activity_id = ? ORDER BY ap.position`,
  );
  return rows.map((r) => ({
    activityId: r.id,
    templateId: r.template_id,
    name: r.name,
    blurb: r.blurb,
    categories: cats.get(r.template_id) ?? [],
    costLevel: r.cost_level,
    adjustedRating: r.adjusted_rating,
    trending: r.trending === 1,
    places: (
      placesStmt.all(r.id) as {
        id: number;
        latitude: number;
        longitude: number;
        adjusted_rating: number;
        price_level: number | null;
      }[]
    ).map(
      (p): PlaceOption => ({
        placeId: p.id,
        latitude: p.latitude,
        longitude: p.longitude,
        adjustedRating: p.adjusted_rating,
        priceLevel: p.price_level,
      }),
    ),
  }));
}

/**
 * Everything the user has told us, as ranking evidence:
 *   passed -> pass | liked (saved) -> like | completed, not reviewed -> done
 *   completed with stars and/or a "would try again" answer -> rating (replaces `done`)
 * This is what closes the loop: reviews written on the Activities tab change Discover's order.
 */
export function loadSignals(db: DB, userId: number): Signal[] {
  const cats = categoriesByTemplate(db);
  const rows = db
    .prepare('SELECT template_id, response, completed, rating, would_repeat FROM user_activity_responses WHERE user_id = ?')
    .all(userId) as {
    template_id: string;
    response: 'liked' | 'passed';
    completed: number;
    rating: number | null;
    would_repeat: number | null;
  }[];
  return rows.map((r): Signal => {
    const base = { templateId: r.template_id, categories: cats.get(r.template_id) ?? [] };
    if (r.response === 'passed') return { ...base, kind: 'pass' };
    if (!r.completed) return { ...base, kind: 'like' };
    if (r.rating == null && r.would_repeat == null) return { ...base, kind: 'done' };
    return { ...base, kind: 'rating', value: r.rating, wouldRepeat: r.would_repeat == null ? null : r.would_repeat === 1 };
  });
}

const locality = (address: string | null) => {
  if (!address) return null;
  const parts = address.split(',').map((s) => s.trim());
  return parts.length >= 3 ? parts[parts.length - 3] : null;
};

function buildCard(db: DB, r: Ranked, now: Date): FeedCard {
  const c = r.candidate as NamedCandidate;
  const place = db
    .prepare('SELECT name, address, rating, review_count FROM places WHERE id = ?')
    .get(r.place.placeId) as { name: string; address: string | null; rating: number | null; review_count: number };

  // Prefer the featured business's photo; otherwise the next-best business that has one.
  const photoRow = db
    .prepare(
      `SELECT p.id FROM activity_places ap JOIN places p ON p.id = ap.place_id
       WHERE ap.activity_id = ? AND p.photo_name IS NOT NULL
       ORDER BY (p.id = ?) DESC, ap.position LIMIT 1`,
    )
    .get(c.activityId, r.place.placeId) as { id: number } | undefined;

  const where = locality(place.address);
  const second =
    place.rating != null
      ? `${place.name} is rated ${place.rating.toFixed(1)}★ from ${place.review_count.toLocaleString('en-US')} reviews${where ? ` in ${where}` : ''}.`
      : `${place.name}${where ? ` in ${where}` : ''} is a good place to start.`;

  return {
    activityId: c.activityId,
    name: c.name,
    description: `${c.blurb ?? ''} ${second}`.trim(),
    categories: c.categories.map((s) => CATEGORY_NAME.get(s) ?? s),
    distanceMiles: kmToMiles(r.distanceKm),
    priceLevel: r.price,
    trending: c.trending,
    place: { name: place.name, rating: place.rating, reviewCount: place.review_count },
    photoUrl: photoRow ? `/api/places/${photoRow.id}/photo` : null,
    attendance: attendanceBar(db, c.activityId, now),
  };
}

/** The user's ranked, still-unseen activities in an area (best first). */
export function rankForUser(svc: PlacesService, userId: number, areaId: number): Ranked[] {
  const profile = getProfile(svc.db, userId);
  if (!profile.location) return [];
  return rank(
    loadCandidates(svc.db, areaId, userId),
    {
      latitude: profile.location.latitude,
      longitude: profile.location.longitude,
      budgetLevel: profile.budgetLevel,
      preferences: profile.preferences,
    },
    loadSignals(svc.db, userId),
    { maxDistanceKm: svc.config.feedMaxDistanceKm },
  );
}

/** The user's next card (or why there isn't one). */
export function getFeed(svc: PlacesService, userId: number): FeedState {
  const { db } = svc;
  const profile = getProfile(db, userId);
  if (!profile.location) return { status: 'unavailable', reason: 'no-location' };

  const { latitude, longitude } = profile.location;
  const area = areaForLocation(db, latitude, longitude, svc.config.searchRadiusM);
  const areaName = `${area.name}, ${area.state}`;
  touchAreaActive(db, area.id, svc.now());

  const ensured = ensureAreaData(svc, area);
  if (ensured.status === 'preparing') return { status: 'preparing', area: areaName };
  if (ensured.status === 'unavailable') return { status: 'unavailable', reason: ensured.reason, area: areaName };

  const ranked = rankForUser(svc, userId, area.id);
  if (!ranked.length) return { status: 'empty', area: areaName };
  return { status: 'ready', card: buildCard(db, ranked[0], svc.now()), remaining: ranked.length, area: areaName };
}

export class FeedError extends Error {
  status: number;
  constructor(message: string, status = 400) {
    super(message);
    this.status = status;
  }
}

/**
 * Record a response. like -> liked; pass -> passed; done -> liked + completed in one step.
 * Responding twice to the same activity keeps the first answer (so a double tap is harmless).
 */
export function respond(db: DB, userId: number, activityId: number, action: 'like' | 'pass' | 'done') {
  const act = db.prepare('SELECT template_id FROM activities WHERE id = ?').get(activityId) as
    | { template_id: string }
    | undefined;
  if (!act) throw new FeedError('No such activity', 404);
  db.prepare(
    `INSERT INTO user_activity_responses (user_id, activity_id, template_id, response, completed, completed_at)
     VALUES (?, ?, ?, ?, ?, CASE WHEN ? = 1 THEN strftime('%Y-%m-%dT%H:%M:%fZ', 'now') END)
     ON CONFLICT(user_id, activity_id) DO NOTHING`,
  ).run(userId, activityId, act.template_id, action === 'pass' ? 'passed' : 'liked', action === 'done' ? 1 : 0, action === 'done' ? 1 : 0);
}
