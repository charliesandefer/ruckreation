import { readFileSync } from 'node:fs';
import { z } from 'zod';
import { transaction, type DB } from '../db.ts';
import { getAreaByKey } from '../places/areas.ts';
import { isValidTimeZone, parseIcs } from './ical.ts';

const HOUR_MS = 3_600_000;
const DAY_MS = 86_400_000;
const MAX_BYTES = 5 * 1024 * 1024;

const httpUrl = z.string().url().refine((u) => /^https?:\/\//i.test(u), 'must be an http(s) URL');

/** One public calendar feed, tied to one activity in one area. */
export const feedSchema = z.object({
  id: z.string().regex(/^[a-z0-9][a-z0-9-]*$/, 'lowercase letters, digits and dashes'),
  /** Shown to users as the event's source, e.g. "Cap City Comedy Club". */
  name: z.string().min(1).max(80),
  /** The .ics (or webcal://) calendar address. */
  url: z.string().min(1).transform((u) => u.replace(/^webcals?:\/\//i, 'https://')).pipe(httpUrl),
  /** A page people can open for the venue; used as the event link when an event has none. */
  homepage: httpUrl,
  /** Area key, e.g. "austin-tx" (see `npm run places -- status`). */
  area: z.string().min(1),
  /** Catalog activity id, e.g. "stand-up-comedy-show". */
  activity: z.string().min(1),
  /** IANA zone for times that don't state one. */
  timezone: z.string().refine(isValidTimeZone, 'not a valid IANA time zone, e.g. America/Chicago'),
});
export type Feed = z.infer<typeof feedSchema>;

export function parseFeedConfig(json: string): { feeds: Feed[]; errors: string[] } {
  let raw: unknown;
  try {
    raw = JSON.parse(json);
  } catch (e) {
    return { feeds: [], errors: [`not valid JSON: ${(e as Error).message}`] };
  }
  if (!Array.isArray(raw)) return { feeds: [], errors: ['expected a JSON array of feeds'] };
  const feeds: Feed[] = [];
  const errors: string[] = [];
  const seen = new Set<string>();
  raw.forEach((item, i) => {
    const r = feedSchema.safeParse(item);
    if (!r.success) {
      errors.push(`feed #${i + 1}: ${r.error.issues.map((x) => `${x.path.join('.') || 'value'} ${x.message}`).join('; ')}`);
    } else if (seen.has(r.data.id)) {
      errors.push(`feed #${i + 1}: duplicate id "${r.data.id}"`);
    } else {
      seen.add(r.data.id);
      feeds.push(r.data);
    }
  });
  return { feeds, errors };
}

export function loadFeedConfig(file: string): { feeds: Feed[]; errors: string[] } {
  try {
    return parseFeedConfig(readFileSync(file, 'utf8'));
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') return { feeds: [], errors: [] };
    return { feeds: [], errors: [(e as Error).message] };
  }
}

export interface FeedResult {
  feedId: string;
  ok: boolean;
  events: number;
  error?: string;
}

export interface ImportOptions {
  now: () => Date;
  fetchImpl?: typeof fetch;
  lookaheadDays?: number;
  /** Skip feeds fetched successfully more recently than this. 0 = always. */
  minIntervalHours?: number;
}

async function download(url: string, fetchImpl: typeof fetch): Promise<string> {
  const res = await fetchImpl(url, {
    headers: { Accept: 'text/calendar, text/plain;q=0.8, */*;q=0.5', 'User-Agent': 'Ruckreation-event-import' },
    redirect: 'follow',
    signal: AbortSignal.timeout(20_000),
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const len = Number(res.headers.get('content-length') ?? 0);
  if (len > MAX_BYTES) throw new Error('feed is larger than 5 MB');
  const text = await res.text();
  if (text.length > MAX_BYTES) throw new Error('feed is larger than 5 MB');
  if (!/BEGIN:VCALENDAR/i.test(text)) throw new Error('not an iCalendar feed (no BEGIN:VCALENDAR)');
  return text;
}

/**
 * Import one feed: replace the events this feed previously supplied with its current upcoming
 * ones. If the download or parse fails, existing events are left alone.
 */
export async function importFeed(db: DB, feed: Feed, opts: ImportOptions): Promise<FeedResult> {
  const now = opts.now();
  const nowIso = now.toISOString();
  const source = `feed:${feed.id}`;
  const note = db.prepare(
    `INSERT INTO event_feed_runs (feed_id, attempt_at, fetched_at, event_count, error) VALUES (?, ?, ?, ?, ?)
     ON CONFLICT(feed_id) DO UPDATE SET attempt_at = excluded.attempt_at, error = excluded.error,
       fetched_at = COALESCE(excluded.fetched_at, event_feed_runs.fetched_at),
       event_count = CASE WHEN excluded.fetched_at IS NULL THEN event_feed_runs.event_count ELSE excluded.event_count END`,
  );
  const fail = (message: string): FeedResult => {
    note.run(feed.id, nowIso, null, 0, message);
    return { feedId: feed.id, ok: false, events: 0, error: message };
  };

  const area = getAreaByKey(db, feed.area);
  if (!area) return fail(`unknown area "${feed.area}"`);
  const act = db.prepare('SELECT id FROM activities WHERE area_id = ? AND template_id = ? AND active = 1').get(area.id, feed.activity) as
    | { id: number }
    | undefined;
  if (!act) return fail(`area ${feed.area} has no active "${feed.activity}" activity yet (seed the area first)`);

  let events;
  try {
    const text = await download(feed.url, opts.fetchImpl ?? fetch);
    events = parseIcs(text, {
      from: now,
      to: new Date(now.getTime() + (opts.lookaheadDays ?? 60) * DAY_MS),
      defaultTimeZone: feed.timezone,
    });
  } catch (e) {
    return fail((e as Error).message);
  }

  const upsert = db.prepare(
    `INSERT INTO events (activity_id, title, starts_at, ends_at, venue_name, source, source_event_id, source_url, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(source, source_event_id) DO UPDATE SET activity_id = excluded.activity_id, title = excluded.title,
       starts_at = excluded.starts_at, ends_at = excluded.ends_at, venue_name = excluded.venue_name,
       source_url = excluded.source_url, updated_at = excluded.updated_at`,
  );
  transaction(db, () => {
    for (const e of events) {
      upsert.run(act.id, e.title.slice(0, 200), e.startsAt, e.endsAt, (e.location ?? feed.name).slice(0, 200), source, e.uid, e.url ?? feed.homepage, nowIso);
    }
    db.prepare('DELETE FROM events WHERE source = ? AND updated_at < ?').run(source, nowIso);
    db.prepare('DELETE FROM events WHERE starts_at < ?').run(nowIso);
    note.run(feed.id, nowIso, nowIso, events.length, null);
  });
  return { feedId: feed.id, ok: true, events: events.length };
}

/** Import every configured feed that is due (or all of them with minIntervalHours = 0). */
export async function importFeeds(db: DB, feeds: Feed[], opts: ImportOptions): Promise<FeedResult[]> {
  const out: FeedResult[] = [];
  const minMs = (opts.minIntervalHours ?? 12) * HOUR_MS;
  for (const feed of feeds) {
    const run = db.prepare('SELECT attempt_at, fetched_at FROM event_feed_runs WHERE feed_id = ?').get(feed.id) as
      | { attempt_at: string; fetched_at: string | null }
      | undefined;
    const now = opts.now().getTime();
    const dueByAge = !run?.fetched_at || now - Date.parse(run.fetched_at) >= minMs;
    const coolingDown = run && now - Date.parse(run.attempt_at) < 15 * 60_000 && minMs > 0;
    if (!dueByAge || coolingDown) continue;
    out.push(await importFeed(db, feed, opts));
  }
  return out;
}

export function startFeedScheduler(db: DB, feeds: Feed[], intervalMs = HOUR_MS): () => void {
  const run = () =>
    importFeeds(db, feeds, { now: () => new Date() }).then(
      (rs) => {
        for (const r of rs) console.log(r.ok ? `[events] feed ${r.feedId}: ${r.events} upcoming events` : `[events] feed ${r.feedId} failed: ${r.error}`);
      },
      (e) => console.error('[events] feed import failed', (e as Error).message),
    );
  const first = setTimeout(run, 20_000);
  const timer = setInterval(run, intervalMs);
  first.unref();
  timer.unref();
  return () => {
    clearTimeout(first);
    clearInterval(timer);
  };
}
