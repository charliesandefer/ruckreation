import type { ActivitiesResponse, ActivityCity, CityRef, ActivityEvent, ActivityItem, ActivityPlace } from '../shared/constants.ts';
import { CATEGORIES, MAX_COMMENT_LENGTH, activityPhotoUrl } from '../shared/constants.ts';
import type { DB } from './db.ts';
import { FeedError } from './feed.ts';
import { haversineKm, kmToMiles } from './geo.ts';
import { getProfile } from './profiles.ts';
import { notSuspended } from './moderation.ts';
import { reportedPlaceIds } from './places/mismatch.ts';
import type { PlacesService } from './places/service.ts';

const CATEGORY_NAME = new Map<string, string>(CATEGORIES.map((c) => [c.slug, c.name]));

export interface ReviewInput {
  rating?: number;
  wouldRepeat?: boolean;
  /** Show this review to other users (default true). */
  public?: boolean;
  /** Short note shown with a public review. Empty text removes it. */
  comment?: string;
}

interface ResponseRow {
  activity_id: number;
  template_id: string;
  name: string;
  blurb: string | null;
  cost_level: number;
  responded_at: string;
  completed: number;
  completed_at: string | null;
  rating: number | null;
  would_repeat: number | null;
  review_public: number;
  comment: string | null;
  area_key: string;
  area_name: string;
  area_state: string;
}

/** A Google Maps link by place id. (The query text is required by the URL format; the id decides.) */
export const mapsUrlFor = (googlePlaceId: string) =>
  `https://www.google.com/maps/search/?api=1&query=Google+Maps&query_place_id=${encodeURIComponent(googlePlaceId)}`;

/**
 * The businesses behind an activity, nearest first. Only ids and coordinates are stored, so the
 * nearest few are looked up live for this request (one billed lookup each, capped by
 * PLACES_DETAIL_PLACES). A business that can't be looked up is left out.
 */
export async function placesFor(
  svc: PlacesService,
  activityId: number,
  origin: { latitude: number; longitude: number } | null,
  userId?: number,
): Promise<ActivityPlace[]> {
  const rows = svc.db
    .prepare(
      `SELECT p.id, p.google_place_id, p.latitude, p.longitude, a.template_id
       FROM activity_places ap JOIN places p ON p.id = ap.place_id JOIN activities a ON a.id = ap.activity_id
       WHERE ap.activity_id = ? ORDER BY ap.position`,
    )
    .all(activityId) as { id: number; google_place_id: string; latitude: number; longitude: number; template_id: string }[];
  const hidden = reportedPlaceIds(svc.db, svc.config.hideAfterReports, userId);
  const near = rows
    .filter((p) => !hidden.get(p.template_id)?.has(p.google_place_id))
    .map((p) => ({ ...p, km: origin ? haversineKm(origin, p) : 0 }))
    .sort((a, b) => a.km - b.km)
    .slice(0, svc.config.detailPlaces);
  const live = await svc.details(near.map((p) => p.google_place_id));
  const out: ActivityPlace[] = [];
  for (const p of near) {
    const d = live.get(p.google_place_id);
    if (!d) continue;
    const mapsUrl = mapsUrlFor(p.google_place_id);
    out.push({
      placeId: p.id,
      name: d.name,
      distanceMiles: origin ? kmToMiles(p.km) : null,
      rating: d.rating,
      reviewCount: d.reviewCount,
      link: d.websiteUrl ?? mapsUrl,
      mapsUrl,
    });
  }
  return out;
}

/** Upcoming events only. Empty until an event source is connected. */
export function eventsFor(db: DB, activityId: number, now: Date, userId: number): ActivityEvent[] {
  const rows = db
    .prepare(
      `SELECT e.id, e.title, e.starts_at, e.ends_at, e.venue_name, e.source, e.source_url,
              (SELECT COUNT(*) FROM event_attendance a WHERE a.event_id = e.id AND a.status = 'going' AND ${notSuspended('a.user_id')}) AS going,
              EXISTS (SELECT 1 FROM event_attendance a WHERE a.event_id = e.id AND a.user_id = ? AND a.status = 'going') AS mine
       FROM events e WHERE e.activity_id = ? AND e.starts_at >= ? ORDER BY e.starts_at LIMIT 10`,
    )
    .all(userId, activityId, now.toISOString()) as {
    id: number;
    title: string;
    starts_at: string;
    ends_at: string | null;
    venue_name: string | null;
    source: string;
    source_url: string;
    going: number;
    mine: number;
  }[];
  return rows.map((e) => ({
    id: e.id,
    title: e.title,
    startsAt: e.starts_at,
    endsAt: e.ends_at,
    venueName: e.venue_name,
    source: e.source,
    sourceUrl: e.source_url,
    attendeeCount: e.going,
    attending: e.mine === 1,
  }));
}

/**
 * The Activities tab: Saved (liked, not done) and Completed (done, with the user's review). Every item
 * carries its city, and `cities` lists the cities the user has activities in plus their current one, so
 * the page can switch between them.
 */
export function listActivities(db: DB, userId: number, now: Date, currentCity: CityRef | null = null): ActivitiesResponse {
  const rows = db
    .prepare(
      `SELECT r.activity_id, r.template_id, t.name, t.blurb, t.cost_level, r.responded_at, r.completed,
              r.completed_at, r.rating, r.would_repeat, r.review_public, r.comment,
              ar.key AS area_key, ar.name AS area_name, ar.state AS area_state
       FROM user_activity_responses r
       JOIN activities a ON a.id = r.activity_id
       JOIN areas ar ON ar.id = a.area_id
       JOIN activity_templates t ON t.id = r.template_id
       WHERE r.user_id = ? AND r.response = 'liked'
       ORDER BY COALESCE(r.completed_at, r.responded_at) DESC, r.activity_id`,
    )
    .all(userId) as unknown as ResponseRow[];

  const cats = new Map<string, string[]>();
  for (const c of db.prepare('SELECT template_id, category_slug FROM activity_template_categories').all() as {
    template_id: string;
    category_slug: string;
  }[]) {
    cats.set(c.template_id, [...(cats.get(c.template_id) ?? []), c.category_slug]);
  }

  const out: ActivitiesResponse = { saved: [], completed: [], cities: [] };
  const cities = new Map<string, ActivityCity>();
  if (currentCity) cities.set(currentCity.key, { ...currentCity, saved: 0, completed: 0, current: true });
  for (const r of rows) {
    const city: CityRef = { key: r.area_key, name: r.area_name, state: r.area_state };
    const entry = cities.get(city.key) ?? { ...city, saved: 0, completed: 0, current: false };
    entry[r.completed ? 'completed' : 'saved']++;
    cities.set(city.key, entry);
    const item: ActivityItem = {
      city,
      activityId: r.activity_id,
      name: r.name,
      blurb: r.blurb,
      categories: (cats.get(r.template_id) ?? []).map((s) => CATEGORY_NAME.get(s) ?? s),
      priceLevel: r.cost_level,
      photoUrl: activityPhotoUrl(r.template_id),
      savedAt: r.responded_at,
      completedAt: r.completed ? (r.completed_at ?? r.responded_at) : null,
      rating: r.completed ? r.rating : null,
      wouldRepeat: r.completed && r.would_repeat != null ? r.would_repeat === 1 : null,
      reviewPublic: r.review_public === 1,
      comment: r.completed ? r.comment : null,
      events: eventsFor(db, r.activity_id, now, userId),
    };
    (r.completed ? out.completed : out.saved).push(item);
  }
  out.cities = [...cities.values()].sort((a, b) => Number(b.current) - Number(a.current) || a.name.localeCompare(b.name) || a.state.localeCompare(b.state));
  return out;
}

function getOwnResponse(db: DB, userId: number, activityId: number) {
  return db
    .prepare('SELECT response, completed FROM user_activity_responses WHERE user_id = ? AND activity_id = ?')
    .get(userId, activityId) as { response: 'liked' | 'passed'; completed: number } | undefined;
}

function applyReview(db: DB, userId: number, activityId: number, review: ReviewInput, now: Date) {
  const sets: string[] = [];
  const args: (string | number | null)[] = [];
  if (review.public !== undefined) {
    sets.push('review_public = ?');
    args.push(review.public ? 1 : 0);
  }
  if (review.rating !== undefined) {
    sets.push('rating = ?');
    args.push(review.rating);
  }
  if (review.wouldRepeat !== undefined) {
    sets.push('would_repeat = ?');
    args.push(review.wouldRepeat ? 1 : 0);
  }
  if (review.comment !== undefined) {
    const text = review.comment.trim();
    if (text.length > MAX_COMMENT_LENGTH) throw new FeedError(`Keep your comment under ${MAX_COMMENT_LENGTH} characters`);
    sets.push('comment = ?');
    args.push(text || null);
  }
  if (!sets.length) return;
  sets.push('reviewed_at = ?');
  args.push(now.toISOString());
  db.prepare(`UPDATE user_activity_responses SET ${sets.join(', ')} WHERE user_id = ? AND activity_id = ?`).run(
    ...args,
    userId,
    activityId,
  );
}

/**
 * Mark a saved activity complete, optionally with a review. Completing something already
 * completed just applies the review. Only activities the user liked can be completed.
 */
export function completeActivity(db: DB, userId: number, activityId: number, review: ReviewInput, now: Date) {
  const row = getOwnResponse(db, userId, activityId);
  if (!row) throw new FeedError('Save this activity first', 404);
  if (row.response !== 'liked') throw new FeedError('You passed on this activity, so it can’t be completed', 409);
  if (!row.completed) {
    db.prepare('UPDATE user_activity_responses SET completed = 1, completed_at = ? WHERE user_id = ? AND activity_id = ?').run(
      now.toISOString(),
      userId,
      activityId,
    );
  }
  applyReview(db, userId, activityId, review, now);
}

/** Set or change the star rating and/or "would try again" answer on a completed activity. */
export function setReview(db: DB, userId: number, activityId: number, review: ReviewInput, now: Date) {
  const row = getOwnResponse(db, userId, activityId);
  if (!row) throw new FeedError('No such activity', 404);
  if (!row.completed) throw new FeedError('Mark this activity complete before reviewing it', 409);
  if (review.rating === undefined && review.wouldRepeat === undefined && review.public === undefined && review.comment === undefined) throw new FeedError('Nothing to update');
  applyReview(db, userId, activityId, review, now);
}
