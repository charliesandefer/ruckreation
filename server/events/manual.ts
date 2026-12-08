import { randomUUID } from 'node:crypto';
import type { DB } from '../db.ts';
import { getAreaByKey } from '../places/areas.ts';
import { isValidTimeZone, localToUtc } from './ical.ts';

export class ManualEventError extends Error {}

/**
 * "2026-12-20T19:30:00-06:00" or "...Z" are exact. A plain "2026-12-20 19:30" needs a time zone
 * (IANA, e.g. America/Chicago), and is read as that zone's wall-clock time.
 */
export function parseWhen(input: string, timeZone?: string): Date {
  const s = input.trim();
  if (/(Z|[+-]\d{2}:?\d{2})$/i.test(s) && /\d{2}:\d{2}/.test(s)) {
    const d = new Date(s);
    if (!Number.isNaN(d.getTime())) return d;
  }
  const m = s.match(/^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})(?::(\d{2}))?$/);
  if (!m) throw new ManualEventError(`Can't read the time "${input}". Use e.g. "2026-12-20 19:30" with a time zone, or "2026-12-20T19:30:00-06:00".`);
  if (!timeZone) throw new ManualEventError(`"${input}" has no UTC offset, so say which time zone it's in (e.g. America/Chicago).`);
  if (!isValidTimeZone(timeZone)) throw new ManualEventError(`"${timeZone}" is not a valid IANA time zone, e.g. America/Chicago.`);
  const [, y, mo, d, h, mi, sec] = m;
  const ms = localToUtc(+y, +mo, +d, +h, +mi, +(sec ?? 0), timeZone);
  const date = new Date(ms);
  // Reject impossible dates like Feb 31 that Date.UTC would roll over.
  const back = new Date(Date.UTC(+y, +mo - 1, +d));
  if (back.getUTCMonth() !== +mo - 1 || +h > 23 || +mi > 59) throw new ManualEventError(`"${input}" is not a real date and time.`);
  return date;
}

export interface ManualEventInput {
  /** Area key, e.g. "austin-tx". */
  area: string;
  /** Catalog activity id, e.g. "bar-trivia-night". */
  activity: string;
  title: string;
  startsAt: Date;
  endsAt?: Date | null;
  venue?: string | null;
  /** Where people can learn more. Required, http(s) only. */
  url: string;
}

export function addManualEvent(db: DB, input: ManualEventInput, now: Date): number {
  const title = input.title.trim();
  if (!title) throw new ManualEventError('Give the event a title.');
  if (title.length > 200) throw new ManualEventError('Title is too long (200 characters max).');
  if (!/^https?:\/\/\S+$/i.test(input.url.trim())) throw new ManualEventError('The link must be an http(s) URL.');
  if (Number.isNaN(input.startsAt.getTime())) throw new ManualEventError('Invalid start time.');
  if (input.startsAt <= now) throw new ManualEventError('That start time is in the past.');
  if (input.endsAt && input.endsAt < input.startsAt) throw new ManualEventError('The end is before the start.');
  const area = getAreaByKey(db, input.area);
  if (!area) throw new ManualEventError(`No area "${input.area}". See \`npm run places -- status\` for area keys.`);
  const act = db.prepare('SELECT id FROM activities WHERE area_id = ? AND template_id = ? AND active = 1').get(area.id, input.activity) as
    | { id: number }
    | undefined;
  if (!act) throw new ManualEventError(`${input.area} has no active "${input.activity}" activity (check the activity id, and that the area is seeded).`);
  const res = db
    .prepare(
      `INSERT INTO events (activity_id, title, starts_at, ends_at, venue_name, source, source_event_id, source_url)
       VALUES (?, ?, ?, ?, ?, 'manual', ?, ?)`,
    )
    .run(act.id, title, input.startsAt.toISOString(), input.endsAt?.toISOString() ?? null, input.venue?.trim().slice(0, 200) || null, `manual-${randomUUID()}`, input.url.trim());
  return Number(res.lastInsertRowid);
}

export interface EventListing {
  id: number;
  source: string;
  area: string;
  activity: string;
  title: string;
  startsAt: string;
  venue: string | null;
}

export function listEvents(db: DB, opts: { manualOnly?: boolean } = {}): EventListing[] {
  return db
    .prepare(
      `SELECT e.id, e.source, a.key AS area, x.template_id AS activity, e.title, e.starts_at AS startsAt, e.venue_name AS venue
       FROM events e JOIN activities x ON x.id = e.activity_id JOIN areas a ON a.id = x.area_id
       ${opts.manualOnly ? "WHERE e.source = 'manual'" : ''}
       ORDER BY e.starts_at, e.id`,
    )
    .all() as unknown as EventListing[];
}

/** Only hand-added events can be removed this way; imported ones are managed by their feed. */
export function removeManualEvent(db: DB, id: number): boolean {
  return db.prepare("DELETE FROM events WHERE id = ? AND source = 'manual'").run(id).changes > 0;
}
