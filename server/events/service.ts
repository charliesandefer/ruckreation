import { transaction, type DB } from '../db.ts';
import { getAreaById, type Area } from '../places/areas.ts';
import { FakeEventsClient } from './fake.ts';
import { TicketmasterClient } from './ticketmaster.ts';
import type { EventsClient } from './types.ts';

const HOUR_MS = 3_600_000;
const DAY_MS = 86_400_000;
const RETRY_COOLDOWN_MS = 15 * 60 * 1000;

export interface EventsConfig {
  provider: 'ticketmaster' | 'fake';
  apiKey: string | null;
  /** Hours between refreshes of an area's events. */
  refreshHours: number;
  /** Only areas with a user in the last N days are refreshed on schedule. */
  activeWindowDays: number;
  lookaheadDays: number;
  radiusMiles: number;
  /** Hard stop on Ticketmaster requests per UTC day (their default quota is 5,000). */
  dailyRequestCap: number;
  /** Pause between requests, to stay under Ticketmaster's 5 requests/second. */
  requestSpacingMs: number;
}

const num = (v: string | undefined, d: number) => {
  const n = v === undefined || v === '' ? NaN : Number(v);
  return Number.isFinite(n) ? n : d;
};

export function loadEventsConfig(env: NodeJS.ProcessEnv = process.env): EventsConfig {
  return {
    provider: env.EVENTS_PROVIDER === 'fake' ? 'fake' : 'ticketmaster',
    apiKey: env.TICKETMASTER_API_KEY?.trim() || null,
    refreshHours: num(env.EVENTS_REFRESH_HOURS, 24),
    activeWindowDays: num(env.EVENTS_ACTIVE_WINDOW_DAYS, 14),
    lookaheadDays: num(env.EVENTS_LOOKAHEAD_DAYS, 60),
    radiusMiles: num(env.EVENTS_RADIUS_MILES, 25),
    dailyRequestCap: num(env.EVENTS_DAILY_REQUEST_CAP, 1000),
    requestSpacingMs: num(env.EVENTS_REQUEST_SPACING_MS, 300),
  };
}

export const DEFAULT_EVENTS_CONFIG: EventsConfig = loadEventsConfig({});

/**
 * Which catalog activities have real dated events, and the Ticketmaster category names that
 * find them. Order matters: an event is attached to the first activity that claims it, so the
 * narrower queries (classical/jazz) come before the broad "Music" one.
 */
export const EVENT_ACTIVITIES: { templateId: string; classifications: string[] }[] = [
  { templateId: 'symphony-chamber-or-jazz-night', classifications: ['Classical', 'Jazz'] },
  { templateId: 'catch-a-local-pro-or-college-game', classifications: ['Sports'] },
  { templateId: 'stand-up-comedy-show', classifications: ['Comedy'] },
  { templateId: 'local-theater-production', classifications: ['Theatre', 'Musical'] },
  { templateId: 'live-music-at-a-small-venue', classifications: ['Music'] },
];

export class EventsService {
  readonly db: DB;
  readonly client: EventsClient | null;
  readonly config: EventsConfig;
  readonly now: () => Date;
  readonly inFlight = new Set<number>();

  constructor(db: DB, client: EventsClient | null, config: EventsConfig, now: () => Date = () => new Date()) {
    this.db = db;
    this.client = client;
    this.config = config;
    this.now = now;
  }

  get available() {
    return this.client !== null;
  }

  /** Reserve one request against the daily cap before making it. */
  private reserve() {
    const day = this.now().toISOString().slice(0, 10);
    transaction(this.db, () => {
      const row = this.db.prepare("SELECT count FROM places_api_usage WHERE period = ? AND kind = 'events'").get(day) as
        | { count: number }
        | undefined;
      if ((row?.count ?? 0) >= this.config.dailyRequestCap) throw new Error(`Daily events request cap of ${this.config.dailyRequestCap} reached`);
      this.db
        .prepare(
          `INSERT INTO places_api_usage (period, kind, count) VALUES (?, 'events', 1)
           ON CONFLICT(period, kind) DO UPDATE SET count = count + 1`,
        )
        .run(day);
    });
  }

  /**
   * Re-fetch upcoming events for every event-type activity in an area. A failed query keeps
   * that activity's existing events. Events that disappeared at the source (or already
   * happened) are removed. Concurrent calls for one area are ignored.
   */
  async refreshArea(areaId: number): Promise<{ stored: number; failed: number; errors: string[] }> {
    const result = { stored: 0, failed: 0, errors: [] as string[] };
    const client = this.client;
    const area = getAreaById(this.db, areaId);
    if (!client || !area || this.inFlight.has(areaId)) return result;
    this.inFlight.add(areaId);
    const started = this.now();
    const startedIso = started.toISOString();
    this.db.prepare('UPDATE areas SET events_attempt_at = ? WHERE id = ?').run(startedIso, areaId);
    const to = new Date(started.getTime() + this.config.lookaheadDays * DAY_MS);

    try {
      const activities = this.db
        .prepare('SELECT id, template_id FROM activities WHERE area_id = ? AND active = 1')
        .all(areaId) as { id: number; template_id: string }[];
      const byTemplate = new Map(activities.map((a) => [a.template_id, a.id]));
      const upsert = this.db.prepare(
        `INSERT INTO events (activity_id, title, starts_at, ends_at, venue_name, source, source_event_id, source_url, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(source, source_event_id) DO UPDATE SET
           title = excluded.title, starts_at = excluded.starts_at, ends_at = excluded.ends_at,
           venue_name = excluded.venue_name, source_url = excluded.source_url, updated_at = excluded.updated_at`,
      );
      // Which activity already owns an event (so an event matching two queries stays with the first).
      const claimed = new Set<string>();
      let first = true;
      let ok = 0;
      for (const q of EVENT_ACTIVITIES) {
        const activityId = byTemplate.get(q.templateId);
        if (!activityId) continue;
        if (!first && this.config.requestSpacingMs > 0) await new Promise((r) => setTimeout(r, this.config.requestSpacingMs));
        first = false;
        try {
          this.reserve();
          const events = await client.searchEvents({
            latitude: area.latitude,
            longitude: area.longitude,
            radiusMiles: this.config.radiusMiles,
            classifications: q.classifications,
            from: started,
            to,
            size: 30,
          });
          ok++;
          transaction(this.db, () => {
            for (const e of events) {
              if (claimed.has(e.sourceEventId)) continue;
              claimed.add(e.sourceEventId);
              upsert.run(activityId, e.title, e.startsAt, e.endsAt, e.venueName, client.source, e.sourceEventId, e.sourceUrl, startedIso);
              result.stored++;
            }
            // Drop this activity's events from this source that the source no longer lists.
            this.db
              .prepare('DELETE FROM events WHERE activity_id = ? AND source = ? AND updated_at < ?')
              .run(activityId, client.source, startedIso);
          });
        } catch (err) {
          result.failed++;
          result.errors.push(`${q.templateId}: ${(err as Error).message}`);
        }
      }
      // Anything already over, from any activity, is just clutter.
      this.db.prepare('DELETE FROM events WHERE starts_at < ?').run(startedIso);
      if (ok > 0 || result.failed === 0) {
        this.db.prepare('UPDATE areas SET events_refreshed_at = ? WHERE id = ?').run(startedIso, areaId);
      }
    } finally {
      this.inFlight.delete(areaId);
    }
    return result;
  }

  /** True if the area's events were never fetched, or are older than the refresh interval. */
  isStale(area: Area): boolean {
    const row = this.db.prepare('SELECT events_refreshed_at, events_attempt_at FROM areas WHERE id = ?').get(area.id) as
      | { events_refreshed_at: string | null; events_attempt_at: string | null }
      | undefined;
    if (!row) return false;
    const now = this.now().getTime();
    if (row.events_attempt_at && now - Date.parse(row.events_attempt_at) < RETRY_COOLDOWN_MS) return false;
    return !row.events_refreshed_at || now - Date.parse(row.events_refreshed_at) > this.config.refreshHours * HOUR_MS;
  }

  /** Fire-and-forget refresh when a user's area has stale events. Never throws. */
  refreshIfStale(area: Area) {
    if (!this.available || this.inFlight.has(area.id) || !this.isStale(area)) return;
    this.refreshArea(area.id).catch((e) => console.error('[events] refresh failed', (e as Error).message));
  }

  /** The scheduled job: refresh events for every recently used area that is due. */
  async refreshDueAreas() {
    const activeSince = new Date(this.now().getTime() - this.config.activeWindowDays * DAY_MS).toISOString();
    const rows = this.db
      .prepare('SELECT id FROM areas WHERE last_active_at IS NOT NULL AND last_active_at >= ? ORDER BY last_active_at DESC')
      .all(activeSince) as { id: number }[];
    for (const r of rows) {
      const area = getAreaById(this.db, r.id);
      if (area && this.isStale(area)) await this.refreshArea(area.id);
    }
  }
}

export function createEventsService(db: DB, config: EventsConfig): EventsService {
  let client: EventsClient | null = null;
  if (config.provider === 'fake') client = new FakeEventsClient();
  else if (config.apiKey) client = new TicketmasterClient(config.apiKey);
  return new EventsService(db, client, config);
}

export function startEventsScheduler(svc: EventsService, intervalMs = HOUR_MS): () => void {
  const run = () => svc.refreshDueAreas().catch((e) => console.error('[events] scheduled refresh failed', (e as Error).message));
  const first = setTimeout(run, 45_000);
  const timer = setInterval(run, intervalMs);
  first.unref();
  timer.unref();
  return () => {
    clearTimeout(first);
    clearInterval(timer);
  };
}
