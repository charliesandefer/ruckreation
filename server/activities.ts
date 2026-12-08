import type { ActivitiesResponse, ActivityEvent, ActivityItem, ActivityPlace } from '../shared/constants.ts';
import { CATEGORIES } from '../shared/constants.ts';
import type { DB } from './db.ts';
import { FeedError } from './feed.ts';
import { haversineKm, kmToMiles } from './geo.ts';
import { getProfile } from './profiles.ts';

const CATEGORY_NAME = new Map<string, string>(CATEGORIES.map((c) => [c.slug, c.name]));

export interface ReviewInput {
  rating?: number;
  wouldRepeat?: boolean;
  /** Show this review to other users (default true). */
  public?: boolean;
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
}

export const mapsUrlFor = (name: string, googlePlaceId: string) =>
  `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(name)}&query_place_id=${encodeURIComponent(googlePlaceId)}`;

export function placesFor(db: DB, activityId: number, origin: { latitude: number; longitude: number } | null): ActivityPlace[] {
  const rows = db
    .prepare(
      `SELECT p.id, p.google_place_id, p.name, p.latitude, p.longitude, p.rating, p.review_count, p.website_url
       FROM activity_places ap JOIN places p ON p.id = ap.place_id
       WHERE ap.activity_id = ? ORDER BY ap.position`,
    )
    .all(activityId) as {
    id: number;
    google_place_id: string;
    name: string;
    latitude: number;
    longitude: number;
    rating: number | null;
    review_count: number;
    website_url: string | null;
  }[];
  return rows
    .map((p): ActivityPlace => {
      const mapsUrl = mapsUrlFor(p.name, p.google_place_id);
      return {
        placeId: p.id,
        name: p.name,
        distanceMiles: origin ? kmToMiles(haversineKm(origin, p)) : null,
        rating: p.rating,
        reviewCount: p.review_count,
        link: p.website_url ?? mapsUrl,
        mapsUrl,
      };
    })
    .sort((a, b) => (a.distanceMiles ?? 0) - (b.distanceMiles ?? 0));
}

/** Upcoming events only. Empty until an event source is connected. */
export function eventsFor(db: DB, activityId: number, now: Date, userId: number): ActivityEvent[] {
  const rows = db
    .prepare(
      `SELECT e.id, e.title, e.starts_at, e.ends_at, e.venue_name, e.source, e.source_url,
              (SELECT COUNT(*) FROM event_attendance a WHERE a.event_id = e.id AND a.status = 'going') AS going,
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

/** The Activities tab: Saved (liked, not done) and Completed (done, with the user's review). */
export function listActivities(db: DB, userId: number, now: Date): ActivitiesResponse {
  const origin = getProfile(db, userId).location;
  const rows = db
    .prepare(
      `SELECT r.activity_id, r.template_id, t.name, t.blurb, t.cost_level, r.responded_at, r.completed,
              r.completed_at, r.rating, r.would_repeat, r.review_public
       FROM user_activity_responses r
       JOIN activities a ON a.id = r.activity_id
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
  const photo = db.prepare(
    `SELECT p.id FROM activity_places ap JOIN places p ON p.id = ap.place_id
     WHERE ap.activity_id = ? AND p.photo_name IS NOT NULL ORDER BY ap.position LIMIT 1`,
  );

  const out: ActivitiesResponse = { saved: [], completed: [] };
  for (const r of rows) {
    const ph = photo.get(r.activity_id) as { id: number } | undefined;
    const item: ActivityItem = {
      activityId: r.activity_id,
      name: r.name,
      blurb: r.blurb,
      categories: (cats.get(r.template_id) ?? []).map((s) => CATEGORY_NAME.get(s) ?? s),
      priceLevel: r.cost_level,
      photoUrl: ph ? `/api/places/${ph.id}/photo` : null,
      savedAt: r.responded_at,
      completedAt: r.completed ? (r.completed_at ?? r.responded_at) : null,
      rating: r.completed ? r.rating : null,
      wouldRepeat: r.completed && r.would_repeat != null ? r.would_repeat === 1 : null,
      reviewPublic: r.review_public === 1,
      places: placesFor(db, r.activity_id, origin),
      events: eventsFor(db, r.activity_id, now, userId),
    };
    (r.completed ? out.completed : out.saved).push(item);
  }
  return out;
}

function getOwnResponse(db: DB, userId: number, activityId: number) {
  return db
    .prepare('SELECT response, completed FROM user_activity_responses WHERE user_id = ? AND activity_id = ?')
    .get(userId, activityId) as { response: 'liked' | 'passed'; completed: number } | undefined;
}

function applyReview(db: DB, userId: number, activityId: number, review: ReviewInput, now: Date) {
  const sets: string[] = [];
  const args: (string | number)[] = [];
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
  if (review.rating === undefined && review.wouldRepeat === undefined && review.public === undefined) throw new FeedError('Nothing to update');
  applyReview(db, userId, activityId, review, now);
}
