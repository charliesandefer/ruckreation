import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { FakePlacesClient } from '../server/places/fake.ts';
import { EventsService, EVENT_ACTIVITIES, DEFAULT_EVENTS_CONFIG } from '../server/events/service.ts';
import { geohash, parseTicketmasterEvent, TicketmasterClient } from '../server/events/ticketmaster.ts';
import type { EventSearch, EventsClient, RawEvent } from '../server/events/types.ts';
import type { ActivitiesResponse, FeedState } from '../shared/constants.ts';
import { makeApp, onboardedAgent, settle, type TestContext } from './helpers.ts';

const KEY = 'tm-secret-key-123';

describe('geohash', () => {
  it('matches the reference example', () => {
    expect(geohash(57.64911, 10.40744, 9)).toBe('u4pruydqq');
  });
  it('is 9 characters of the base32 alphabet by default', () => {
    expect(geohash(30.27, -97.74)).toMatch(/^[0-9bcdefghjkmnpqrstuvwxyz]{9}$/);
  });
});

describe('parseTicketmasterEvent', () => {
  const good = {
    id: 'Z7r9jZ1A7',
    name: ' Austin FC vs. LAFC ',
    url: 'https://www.ticketmaster.com/event/abc',
    dates: { start: { dateTime: '2026-12-20T02:30:00Z' }, status: { code: 'onsale' } },
    _embedded: { venues: [{ name: 'Q2 Stadium' }] },
  };
  it('maps the fields we keep', () => {
    expect(parseTicketmasterEvent(good)).toEqual({
      sourceEventId: 'Z7r9jZ1A7',
      title: 'Austin FC vs. LAFC',
      startsAt: '2026-12-20T02:30:00.000Z',
      endsAt: null,
      venueName: 'Q2 Stadium',
      sourceUrl: 'https://www.ticketmaster.com/event/abc',
    });
  });
  it('skips events with no exact time, no link, a non-http link, or that are cancelled', () => {
    expect(parseTicketmasterEvent({ ...good, dates: { start: {} } })).toBeNull();
    expect(parseTicketmasterEvent({ ...good, url: undefined })).toBeNull();
    expect(parseTicketmasterEvent({ ...good, url: 'javascript:alert(1)' })).toBeNull();
    expect(parseTicketmasterEvent({ ...good, dates: { ...good.dates, status: { code: 'cancelled' } } })).toBeNull();
    expect(parseTicketmasterEvent({ ...good, id: undefined })).toBeNull();
  });
  it('tolerates a missing venue', () => {
    expect(parseTicketmasterEvent({ ...good, _embedded: undefined })?.venueName).toBeNull();
  });
});

describe('TicketmasterClient', () => {
  const search: EventSearch = {
    latitude: 30.27,
    longitude: -97.74,
    radiusMiles: 25,
    classifications: ['Classical', 'Jazz'],
    from: new Date('2026-12-08T12:00:00.123Z'),
    to: new Date('2027-02-06T12:00:00Z'),
    size: 30,
  };

  it('sends the documented query and parses the events', async () => {
    let seen = '';
    const client = new TicketmasterClient(KEY, (async (url: string) => {
      seen = url;
      return new Response(JSON.stringify({ _embedded: { events: [{ id: 'a', name: 'A', url: 'https://tm.example/a', dates: { start: { dateTime: '2026-12-20T20:00:00Z' } } }, { id: 'b' }] } }));
    }) as unknown as typeof fetch);
    const events = await client.searchEvents(search);
    expect(events.map((e) => e.sourceEventId)).toEqual(['a']); // 'b' is unusable and dropped
    const u = new URL(seen);
    expect(u.origin + u.pathname).toBe('https://app.ticketmaster.com/discovery/v2/events.json');
    expect(u.searchParams.get('classificationName')).toBe('Classical,Jazz');
    expect(u.searchParams.get('geoPoint')).toBe(geohash(30.27, -97.74));
    expect(u.searchParams.get('radius')).toBe('25');
    expect(u.searchParams.get('unit')).toBe('miles');
    expect(u.searchParams.get('startDateTime')).toBe('2026-12-08T12:00:00Z');
    expect(u.searchParams.get('sort')).toBe('date,asc');
  });

  it('handles no results', async () => {
    const client = new TicketmasterClient(KEY, (async () => new Response('{}')) as unknown as typeof fetch);
    expect(await client.searchEvents(search)).toEqual([]);
  });

  it('errors carry the status but never the key', async () => {
    for (const status of [401, 429, 500]) {
      const client = new TicketmasterClient(KEY, (async () => new Response('nope', { status })) as unknown as typeof fetch);
      const err = await client.searchEvents(search).then(
        () => null,
        (e: Error) => e,
      );
      expect(err).toBeTruthy();
      expect(err!.message).not.toContain(KEY);
      expect(err!.message).toMatch(/429|500|401/);
    }
  });
});

/** Scripted client: returns whatever the test sets per classification, and records requests. */
class ScriptedClient implements EventsClient {
  readonly source = 'ticketmaster';
  byClass = new Map<string, RawEvent[] | Error>();
  calls: string[][] = [];
  async searchEvents(req: EventSearch) {
    this.calls.push(req.classifications);
    const r = this.byClass.get(req.classifications[0]);
    if (r instanceof Error) throw r;
    return r ?? [];
  }
}
const ev = (id: string, daysFromNow: number, now: Date): RawEvent => ({
  sourceEventId: id,
  title: `Event ${id}`,
  startsAt: new Date(now.getTime() + daysFromNow * 86_400_000).toISOString(),
  endsAt: null,
  venueName: 'Venue',
  sourceUrl: `https://tm.example/${id}`,
});

let ctx: TestContext;
beforeEach(() => {
  ctx = makeApp({ client: new FakePlacesClient(), config: { apiKey: 'AIza-x' } });
});
afterEach(() => ctx.cleanup());

async function areaWithActivities() {
  const u = await onboardedAgent(ctx);
  await u.agent.get('/api/feed').expect(200);
  await settle(ctx);
  const areaId = (ctx.db.prepare('SELECT id FROM areas LIMIT 1').get() as { id: number }).id;
  return { ...u, areaId };
}
const activityId = (areaId: number, templateId: string) =>
  (ctx.db.prepare('SELECT id FROM activities WHERE area_id = ? AND template_id = ?').get(areaId, templateId) as { id: number }).id;
const svcWith = (client: EventsClient | null, over = {}) =>
  new EventsService(ctx.db, client, { ...DEFAULT_EVENTS_CONFIG, requestSpacingMs: 0, ...over }, () => ctx.places.now());
const eventRows = () => ctx.db.prepare('SELECT activity_id, source_event_id, title FROM events ORDER BY source_event_id').all() as { activity_id: number; source_event_id: string; title: string }[];

describe('the catalog entries Ticketmaster is mapped to exist', () => {
  it('every mapped template id is a real catalog template', async () => {
    const ids = new Set((ctx.db.prepare('SELECT id FROM activity_templates').all() as { id: string }[]).map((r) => r.id));
    for (const q of EVENT_ACTIVITIES) expect(ids.has(q.templateId), q.templateId).toBe(true);
  });
});

describe('refreshing an area', () => {
  it('stores events against the right activities, once each', async () => {
    const { areaId } = await areaWithActivities();
    const now = ctx.places.now();
    const client = new ScriptedClient();
    client.byClass.set('Classical', [ev('c1', 5, now), ev('shared', 6, now)]);
    client.byClass.set('Sports', [ev('s1', 3, now)]);
    client.byClass.set('Music', [ev('m1', 4, now), ev('shared', 6, now)]); // "shared" also matches the broad query
    const res = await svcWith(client).refreshArea(areaId);
    expect(res.failed).toBe(0);
    expect(client.calls).toHaveLength(EVENT_ACTIVITIES.length);
    const symphony = activityId(areaId, 'symphony-chamber-or-jazz-night');
    expect(eventRows()).toEqual([
      { activity_id: activityId(areaId, 'live-music-at-a-small-venue'), source_event_id: 'm1', title: 'Event m1' },
      { activity_id: activityId(areaId, 'catch-a-local-pro-or-college-game'), source_event_id: 's1', title: 'Event s1' },
      { activity_id: symphony, source_event_id: 'c1', title: 'Event c1' },
      { activity_id: symphony, source_event_id: 'shared', title: 'Event shared' }, // first query wins
    ].sort((a, b) => a.source_event_id.localeCompare(b.source_event_id)));
  });

  it('updates changed events and removes ones the source dropped', async () => {
    const { areaId } = await areaWithActivities();
    const now = ctx.places.now();
    const client = new ScriptedClient();
    client.byClass.set('Sports', [ev('s1', 3, now), ev('s2', 4, now)]);
    const svc = svcWith(client);
    await svc.refreshArea(areaId);
    ctx.setNow(new Date(now.getTime() + 3_600_000));
    client.byClass.set('Sports', [{ ...ev('s1', 3, now), title: 'Renamed' }]);
    await svc.refreshArea(areaId);
    expect(eventRows().map((r) => [r.source_event_id, r.title])).toEqual([['s1', 'Renamed']]);
  });

  it('a failed query keeps that activity’s old events and the others still update', async () => {
    const { areaId } = await areaWithActivities();
    const now = ctx.places.now();
    const client = new ScriptedClient();
    client.byClass.set('Sports', [ev('s1', 3, now)]);
    client.byClass.set('Comedy', [ev('k1', 3, now)]);
    const svc = svcWith(client);
    await svc.refreshArea(areaId);
    ctx.setNow(new Date(now.getTime() + 3_600_000));
    client.byClass.set('Sports', new Error('Ticketmaster returned HTTP 500'));
    client.byClass.set('Comedy', [ev('k2', 5, now)]);
    const res = await svc.refreshArea(areaId);
    expect(res.failed).toBe(1);
    expect(res.errors[0]).toContain('catch-a-local-pro-or-college-game');
    expect(eventRows().map((r) => r.source_event_id)).toEqual(['k2', 's1']);
  });

  it('removes events that have already happened', async () => {
    const { areaId } = await areaWithActivities();
    const now = ctx.places.now();
    const aid = activityId(areaId, 'stand-up-comedy-show');
    ctx.db.prepare("INSERT INTO events (activity_id, title, starts_at, source, source_event_id, source_url) VALUES (?, 'Old', ?, 'other', 'old', 'https://x.example')").run(aid, new Date(now.getTime() - 86_400_000).toISOString());
    await svcWith(new ScriptedClient()).refreshArea(areaId);
    expect(eventRows()).toEqual([]);
  });

  it('stops at the daily request cap', async () => {
    const { areaId } = await areaWithActivities();
    const client = new ScriptedClient();
    const res = await svcWith(client, { dailyRequestCap: 2 }).refreshArea(areaId);
    expect(client.calls).toHaveLength(2);
    expect(res.failed).toBe(EVENT_ACTIVITIES.length - 2);
    expect(res.errors[0]).toContain('cap');
  });

  it('ignores a second refresh of the same area while one is running', async () => {
    const { areaId } = await areaWithActivities();
    const client = new ScriptedClient();
    const svc = svcWith(client);
    await Promise.all([svc.refreshArea(areaId), svc.refreshArea(areaId)]);
    expect(client.calls).toHaveLength(EVENT_ACTIVITIES.length); // not doubled
  });

  it('does nothing without a provider', async () => {
    const { areaId } = await areaWithActivities();
    const svc = svcWith(null);
    expect(svc.available).toBe(false);
    expect(await svc.refreshArea(areaId)).toMatchObject({ stored: 0, failed: 0 });
  });
});

describe('staleness', () => {
  it('refreshes at most once a day, and backs off after an attempt', async () => {
    const { areaId } = await areaWithActivities();
    const svc = svcWith(new ScriptedClient());
    const area = () => ctx.db.prepare('SELECT * FROM areas WHERE id = ?').get(areaId) as never;
    const fresh = () => ({ id: areaId }) as Parameters<EventsService['isStale']>[0];
    expect(svc.isStale(fresh())).toBe(true);
    await svc.refreshArea(areaId);
    void area;
    expect(svc.isStale(fresh())).toBe(false);
    ctx.setNow(new Date(ctx.places.now().getTime() + 23 * 3_600_000));
    expect(svc.isStale(fresh())).toBe(false);
    ctx.setNow(new Date(ctx.places.now().getTime() + 2 * 3_600_000));
    expect(svc.isStale(fresh())).toBe(true);
  });

  it('a total failure doesn’t mark the area fresh, but is not retried for a few minutes', async () => {
    const { areaId } = await areaWithActivities();
    const client = new ScriptedClient();
    for (const q of EVENT_ACTIVITIES) client.byClass.set(q.classifications[0], new Error('down'));
    const svc = svcWith(client);
    await svc.refreshArea(areaId);
    const a = { id: areaId } as Parameters<EventsService['isStale']>[0];
    expect(svc.isStale(a)).toBe(false); // cooldown
    ctx.setNow(new Date(ctx.places.now().getTime() + 20 * 60_000));
    expect(svc.isStale(a)).toBe(true); // never succeeded, so still due
  });
});

describe('events reach the Activities tab', () => {
  it('a refresh stores events that then show on the saved activity, with a source link', async () => {
    const { agent, areaId } = await areaWithActivities();
    const aid = activityId(areaId, 'stand-up-comedy-show');
    await agent.post(`/api/feed/${aid}/respond`).send({ action: 'like' }).expect(200);

    const client = new ScriptedClient();
    client.byClass.set('Comedy', [ev('k1', 5, ctx.places.now())]);
    await svcWith(client).refreshArea(areaId);

    const res = (await agent.get('/api/activities').expect(200)).body as ActivitiesResponse;
    const comedy = res.saved.find((s) => s.activityId === aid)!;
    expect(comedy.events).toHaveLength(1);
    expect(comedy.events[0]).toMatchObject({ title: 'Event k1', source: 'ticketmaster', sourceUrl: 'https://tm.example/k1', attendeeCount: 0 });
  });

  it('visiting the tab with an events provider configured kicks off a refresh in the background', async () => {
    const client = new ScriptedClient();
    const events = svcWith(client);
    ctx.cleanup();
    const { createApp } = await import('../server/app.ts');
    ctx = makeApp({ client: new FakePlacesClient(), config: { apiKey: 'AIza-x' } });
    const app = createApp({ db: ctx.db, uploadDir: ctx.uploadDir, photoDir: ctx.photoDir, places: ctx.places, events: new EventsService(ctx.db, client, { ...DEFAULT_EVENTS_CONFIG, requestSpacingMs: 0 }, () => ctx.places.now()) });
    void events;
    const request = (await import('supertest')).default;
    const agent = request.agent(app);
    await agent.post('/api/auth/signup').send({ email: 'ev@example.com', password: 'correct horse', displayName: 'Ev' }).expect(201);
    await agent.put('/api/profile/location').send({ mode: 'city', city: 'Austin', state: 'TX' }).expect(200);
    await agent.get('/api/feed').expect(200);
    await settle(ctx);
    await agent.get('/api/activities').expect(200);
    await new Promise((r) => setTimeout(r, 100));
    expect(client.calls.length).toBe(EVENT_ACTIVITIES.length);
    await agent.get('/api/activities').expect(200); // fresh now: no second round
    await new Promise((r) => setTimeout(r, 50));
    expect(client.calls.length).toBe(EVENT_ACTIVITIES.length);
  });
});
