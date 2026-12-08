import { CATEGORIES } from '../shared/constants.ts';
import type { ActivityDetail, CommunityRating, EventView, FeedCard, PublicReview, PublicUser } from '../shared/constants.ts';
import { eventsFor, placesFor } from './activities.ts';
import type { DB } from './db.ts';
import { FeedError } from './feed.ts';
import { getProfile, avatarUrl } from './profiles.ts';

const CATEGORY_NAME = new Map<string, string>(CATEGORIES.map((c) => [c.slug, c.name]));
const MAX_REVIEWS = 20;
const MAX_ATTENDEES = 100;

/** The only fields of a person other users ever get: display name and picture. */
export function publicUser(db: DB, userId: number): PublicUser | null {
  const row = db.prepare('SELECT display_name, avatar_path FROM profiles WHERE user_id = ?').get(userId) as
    | { display_name: string; avatar_path: string | null }
    | undefined;
  return row ? { id: userId, displayName: row.display_name, avatarUrl: avatarUrl(row.avatar_path) } : null;
}

/**
 * A review is visible to others only when it is completed, not marked private, and has an answer
 * in it. This one condition is the single source of truth for both the aggregate and the list.
 */
const VISIBLE = 'r.completed = 1 AND r.review_public = 1';

/** Community rating from other users' public ratings (the viewer's own are never included). */
export function communityRating(db: DB, activityId: number, viewerId: number): CommunityRating {
  const row = db
    .prepare(
      `SELECT COUNT(r.rating) AS n, AVG(r.rating) AS avg, COUNT(r.would_repeat) AS wn, SUM(r.would_repeat) AS yes
       FROM user_activity_responses r
       WHERE r.activity_id = ? AND r.user_id != ? AND ${VISIBLE}`,
    )
    .get(activityId, viewerId) as { n: number; avg: number | null; wn: number; yes: number | null };
  return {
    average: row.n > 0 && row.avg !== null ? Math.round(row.avg * 10) / 10 : null,
    count: row.n,
    wouldRepeatPercent: row.wn > 0 ? Math.round(((row.yes ?? 0) / row.wn) * 100) : null,
  };
}

export function publicReviews(db: DB, activityId: number, viewerId: number): PublicReview[] {
  const rows = db
    .prepare(
      `SELECT r.user_id, r.rating, r.would_repeat, r.reviewed_at
       FROM user_activity_responses r
       WHERE r.activity_id = ? AND r.user_id != ? AND ${VISIBLE} AND (r.rating IS NOT NULL OR r.would_repeat IS NOT NULL)
       ORDER BY COALESCE(r.reviewed_at, r.completed_at) DESC, r.user_id LIMIT ?`,
    )
    .all(activityId, viewerId, MAX_REVIEWS) as { user_id: number; rating: number | null; would_repeat: number | null; reviewed_at: string | null }[];
  const out: PublicReview[] = [];
  for (const r of rows) {
    const user = publicUser(db, r.user_id);
    if (user) out.push({ user, rating: r.rating, wouldRepeat: r.would_repeat === null ? null : r.would_repeat === 1, reviewedAt: r.reviewed_at });
  }
  return out;
}

/** Everything the activity detail page shows. Any signed-in user may open any activity. */
export function activityDetail(db: DB, userId: number, activityId: number, now: Date): ActivityDetail {
  const a = db
    .prepare(
      `SELECT x.id, x.template_id, x.adjusted_rating, x.review_total, t.name, t.blurb, t.cost_level
       FROM activities x JOIN activity_templates t ON t.id = x.template_id WHERE x.id = ?`,
    )
    .get(activityId) as
    | { id: number; template_id: string; adjusted_rating: number; review_total: number; name: string; blurb: string | null; cost_level: number }
    | undefined;
  if (!a) throw new FeedError('No such activity', 404);

  const cats = (
    db.prepare('SELECT category_slug FROM activity_template_categories WHERE template_id = ?').all(a.template_id) as { category_slug: string }[]
  ).map((c) => CATEGORY_NAME.get(c.category_slug) ?? c.category_slug);
  const photo = db
    .prepare(
      `SELECT p.id FROM activity_places ap JOIN places p ON p.id = ap.place_id
       WHERE ap.activity_id = ? AND p.photo_name IS NOT NULL ORDER BY ap.position LIMIT 1`,
    )
    .get(a.id) as { id: number } | undefined;
  const mineRow = db
    .prepare('SELECT response, completed, rating, would_repeat, review_public FROM user_activity_responses WHERE user_id = ? AND activity_id = ?')
    .get(userId, a.id) as
    | { response: string; completed: number; rating: number | null; would_repeat: number | null; review_public: number }
    | undefined;

  return {
    activityId: a.id,
    name: a.name,
    blurb: a.blurb,
    categories: cats,
    priceLevel: a.cost_level,
    photoUrl: photo ? `/api/places/${photo.id}/photo` : null,
    google: a.review_total > 0 ? { rating: Math.round(a.adjusted_rating * 10) / 10, reviewCount: a.review_total } : null,
    community: communityRating(db, a.id, userId),
    reviews: publicReviews(db, a.id, userId),
    mine:
      mineRow && mineRow.response === 'liked'
        ? {
            completed: mineRow.completed === 1,
            rating: mineRow.rating,
            wouldRepeat: mineRow.would_repeat === null ? null : mineRow.would_repeat === 1,
            public: mineRow.review_public === 1,
          }
        : null,
    places: placesFor(db, a.id, getProfile(db, userId).location),
    events: eventsFor(db, a.id, now, userId),
  };
}

// --- Event attendance --------------------------------------------------------------------

export function eventView(db: DB, userId: number, eventId: number, now: Date): EventView {
  const e = db
    .prepare(
      `SELECT e.id, e.activity_id, e.title, e.starts_at, e.ends_at, e.venue_name, e.source, e.source_url, t.name AS activity_name
       FROM events e JOIN activities x ON x.id = e.activity_id JOIN activity_templates t ON t.id = x.template_id
       WHERE e.id = ?`,
    )
    .get(eventId) as
    | { id: number; activity_id: number; title: string; starts_at: string; ends_at: string | null; venue_name: string | null; source: string; source_url: string; activity_name: string }
    | undefined;
  if (!e) throw new FeedError('No such event', 404);

  const count = (db.prepare("SELECT COUNT(*) AS n FROM event_attendance WHERE event_id = ? AND status = 'going'").get(eventId) as { n: number }).n;
  const going = db
    .prepare("SELECT user_id FROM event_attendance WHERE event_id = ? AND status = 'going' ORDER BY (user_id = ?) DESC, created_at, user_id LIMIT ?")
    .all(eventId, userId, MAX_ATTENDEES) as { user_id: number }[];
  const attendees: PublicUser[] = [];
  for (const g of going) {
    const u = publicUser(db, g.user_id);
    if (u) attendees.push(u);
  }
  return {
    id: e.id,
    activityId: e.activity_id,
    activityName: e.activity_name,
    title: e.title,
    startsAt: e.starts_at,
    endsAt: e.ends_at,
    venueName: e.venue_name,
    source: e.source,
    sourceUrl: e.source_url,
    attendeeCount: count,
    attending: going.some((g) => g.user_id === userId),
    past: e.starts_at < now.toISOString(),
    attendees,
  };
}

/** Mark the user as planning to attend. Idempotent. Past events can't be joined. */
export function attendEvent(db: DB, userId: number, eventId: number, now: Date) {
  const e = db.prepare('SELECT starts_at FROM events WHERE id = ?').get(eventId) as { starts_at: string } | undefined;
  if (!e) throw new FeedError('No such event', 404);
  if (e.starts_at < now.toISOString()) throw new FeedError('This event has already happened', 409);
  db.prepare(
    `INSERT INTO event_attendance (event_id, user_id, status) VALUES (?, ?, 'going')
     ON CONFLICT(event_id, user_id) DO UPDATE SET status = 'going'`,
  ).run(eventId, userId);
}

/** Un-mark. Always allowed (even for past or unknown events), and harmless if not attending. */
export function leaveEvent(db: DB, userId: number, eventId: number) {
  db.prepare('DELETE FROM event_attendance WHERE event_id = ? AND user_id = ?').run(eventId, userId);
}

/**
 * For a Discover card: the upcoming event with the most people planning to attend (soonest on a
 * tie). Null when there's no upcoming event or nobody has declared, so the bar never shows "0".
 */
export function attendanceBar(db: DB, activityId: number, now: Date): FeedCard['attendance'] {
  const row = db
    .prepare(
      `SELECT e.id, e.title, e.starts_at, COUNT(a.user_id) AS n
       FROM events e JOIN event_attendance a ON a.event_id = e.id AND a.status = 'going'
       WHERE e.activity_id = ? AND e.starts_at >= ?
       GROUP BY e.id ORDER BY n DESC, e.starts_at LIMIT 1`,
    )
    .get(activityId, now.toISOString()) as { id: number; title: string; starts_at: string; n: number } | undefined;
  return row && row.n > 0 ? { eventId: row.id, eventTitle: row.title, startsAt: row.starts_at, count: row.n } : null;
}
