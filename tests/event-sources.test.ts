import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { FakePlacesClient } from '../server/places/fake.ts';
import { importFeed, importFeeds, parseFeedConfig, type Feed } from '../server/events/feeds.ts';
import { addManualEvent, listEvents, ManualEventError, parseWhen, removeManualEvent } from '../server/events/manual.ts';
import type { ActivitiesResponse } from '../shared/constants.ts';
import { makeApp, onboardedAgent, settle, type TestContext } from './helpers.ts';

let ctx: TestContext;
beforeEach(() => {
  ctx = makeApp({ client: new FakePlacesClient(), config: { apiKey: 'AIza-x' } });
});
afterEach(() => ctx.cleanup());

async function seeded() {
  const u = await onboardedAgent(ctx);
  await u.agent.get('/api/feed').expect(200);
  await settle(ctx);
  const area = ctx.db.prepare('SELECT id, key FROM areas LIMIT 1').get() as { id: number; key: string };
  return { ...u, area };
}
const activityId = (areaId: number, t: string) => (ctx.db.prepare('SELECT id FROM activities WHERE area_id = ? AND template_id = ?').get(areaId, t) as { id: number }).id;
const rows = () => ctx.db.prepare('SELECT source, source_event_id, title, venue_name, source_url, starts_at FROM events ORDER BY starts_at, id').all() as Record<string, string>[];

const ics = (...events: string[]) => ['BEGIN:VCALENDAR', 'VERSION:2.0', ...events.map((e) => `BEGIN:VEVENT\r\n${e}\r\nEND:VEVENT`), 'END:VCALENDAR'].join('\r\n');
const vev = (uid: string, title: string, start: string, extra = '') => `UID:${uid}\r\nSUMMARY:${title}\r\nDTSTART:${start}${extra ? `\r\n${extra}` : ''}`;
const fetchOf = (body: string | (() => Response)) => (async () => (typeof body === 'string' ? new Response(body) : body())) as unknown as typeof fetch;

const feed = (area: string): Feed => ({
  id: 'cap-city',
  name: 'Cap City Comedy',
  url: 'https://venue.example/cal.ics',
  homepage: 'https://venue.example/',
  area,
  activity: 'stand-up-comedy-show',
  timezone: 'America/Chicago',
});

describe('feed configuration', () => {
  const good = { id: 'a', name: 'A', url: 'webcal://v.example/cal.ics', homepage: 'https://v.example', area: 'austin-tx', activity: 'bar-trivia-night', timezone: 'America/Chicago' };
  it('accepts a valid feed and turns webcal:// into https://', () => {
    const r = parseFeedConfig(JSON.stringify([good]));
    expect(r.errors).toEqual([]);
    expect(r.feeds[0].url).toBe('https://v.example/cal.ics');
  });
  it('reports each problem without dropping the good feeds', () => {
    const r = parseFeedConfig(JSON.stringify([good, { ...good, id: 'b', timezone: 'Mars/Base' }, { ...good, id: 'c', url: 'ftp://x.example/c.ics' }, good]));
    expect(r.feeds.map((f) => f.id)).toEqual(['a']);
    expect(r.errors).toHaveLength(3);
    expect(r.errors.join('\n')).toMatch(/timezone/);
    expect(r.errors.join('\n')).toMatch(/duplicate id "a"/);
  });
  it('rejects non-JSON and non-arrays', () => {
    expect(parseFeedConfig('nope').errors[0]).toMatch(/not valid JSON/);
    expect(parseFeedConfig('{}').errors[0]).toMatch(/array/);
    expect(parseFeedConfig('[]')).toEqual({ feeds: [], errors: [] });
  });
});

describe('importing a calendar feed', () => {
  const now = () => ctx.places.now();
  const body = () => ics(vev('e1', 'Open Mic', '20261220T020000Z', 'URL:https://venue.example/e1\r\nLOCATION:Back Room'), vev('e2', 'Headliner', '20261222T020000Z'));

  it('stores upcoming events on the right activity, with a link to the venue when an event has none', async () => {
    const { area } = await seeded();
    const r = await importFeed(ctx.db, feed(area.key), { now, fetchImpl: fetchOf(body()) });
    expect(r).toMatchObject({ ok: true, events: 2 });
    expect(rows()).toEqual([
      { source: 'feed:cap-city', source_event_id: 'e1', title: 'Open Mic', venue_name: 'Back Room', source_url: 'https://venue.example/e1', starts_at: '2026-12-20T02:00:00.000Z' },
      { source: 'feed:cap-city', source_event_id: 'e2', title: 'Headliner', venue_name: 'Cap City Comedy', source_url: 'https://venue.example/', starts_at: '2026-12-22T02:00:00.000Z' },
    ]);
    expect((ctx.db.prepare('SELECT activity_id FROM events LIMIT 1').get() as { activity_id: number }).activity_id).toBe(activityId(area.id, 'stand-up-comedy-show'));
  });

  it('re-importing updates changes and drops events the feed no longer lists', async () => {
    const { area } = await seeded();
    await importFeed(ctx.db, feed(area.key), { now, fetchImpl: fetchOf(body()) });
    ctx.setNow(new Date(now().getTime() + 3_600_000));
    const next = ics(vev('e1', 'Open Mic (new time)', '20261220T030000Z'));
    await importFeed(ctx.db, feed(area.key), { now, fetchImpl: fetchOf(next) });
    expect(rows().map((r) => [r.source_event_id, r.title])).toEqual([['e1', 'Open Mic (new time)']]);
  });

  it('a failed download or a non-calendar response keeps the existing events and records why', async () => {
    const { area } = await seeded();
    await importFeed(ctx.db, feed(area.key), { now, fetchImpl: fetchOf(body()) });
    for (const [label, f, msg] of [
      ['500', fetchOf(() => new Response('no', { status: 500 })), /HTTP 500/],
      ['html', fetchOf('<html>Sign in</html>'), /not an iCalendar/],
      ['network', (async () => { throw new Error('ECONNRESET'); }) as unknown as typeof fetch, /ECONNRESET/],
    ] as const) {
      const r = await importFeed(ctx.db, feed(area.key), { now, fetchImpl: f });
      expect(r.ok, label).toBe(false);
      expect(r.error, label).toMatch(msg);
      expect(rows(), label).toHaveLength(2);
    }
    const run = ctx.db.prepare('SELECT fetched_at, event_count, error FROM event_feed_runs WHERE feed_id = ?').get('cap-city') as { fetched_at: string; event_count: number; error: string };
    expect(run.fetched_at).toBeTruthy(); // the earlier success is remembered
    expect(run.event_count).toBe(2);
    expect(run.error).toMatch(/ECONNRESET/);
  });

  it('explains an unknown area or an activity that is not in the area', async () => {
    const { area } = await seeded();
    expect((await importFeed(ctx.db, feed('nowhere-zz'), { now, fetchImpl: fetchOf(body()) })).error).toMatch(/unknown area/);
    expect((await importFeed(ctx.db, { ...feed(area.key), activity: 'not-a-thing' }, { now, fetchImpl: fetchOf(body()) })).error).toMatch(/no active/);
  });

  it('does not re-download a feed more than once per interval, and retries failures after a cooldown', async () => {
    const { area } = await seeded();
    let calls = 0;
    const counting = (async () => { calls++; return new Response(body()); }) as unknown as typeof fetch;
    const opts = { now, fetchImpl: counting, minIntervalHours: 12 };
    await importFeeds(ctx.db, [feed(area.key)], opts);
    await importFeeds(ctx.db, [feed(area.key)], opts);
    expect(calls).toBe(1);
    ctx.setNow(new Date(now().getTime() + 13 * 3_600_000));
    await importFeeds(ctx.db, [feed(area.key)], opts);
    expect(calls).toBe(2);
    await importFeeds(ctx.db, [feed(area.key)], { ...opts, minIntervalHours: 0 });
    expect(calls).toBe(3); // "import now" always runs
  });

  it('feed events show up on the Activities tab for a user who saved the activity', async () => {
    const { agent, area } = await seeded();
    const aid = activityId(area.id, 'stand-up-comedy-show');
    await agent.post(`/api/feed/${aid}/respond`).send({ action: 'like' }).expect(200);
    await importFeed(ctx.db, feed(area.key), { now, fetchImpl: fetchOf(body()) });
    const res = (await agent.get('/api/activities').expect(200)).body as ActivitiesResponse;
    expect(res.saved[0].events.map((e) => e.title)).toEqual(['Open Mic', 'Headliner']);
    expect(res.saved[0].events[0]).toMatchObject({ sourceUrl: 'https://venue.example/e1', venueName: 'Back Room', source: 'feed:cap-city' });
  });
});

describe('manual events', () => {
  const base = (areaKey: string) => ({ area: areaKey, activity: 'bar-trivia-night', title: 'Trivia at Pint House', startsAt: new Date('2026-12-20T02:00:00Z'), url: 'https://pinthouse.example/trivia', venue: 'Pint House' });

  it('reads times with an offset, or local times with a zone', () => {
    expect(parseWhen('2026-12-20T19:30:00-06:00').toISOString()).toBe('2026-12-21T01:30:00.000Z');
    expect(parseWhen('2026-12-21T01:30:00Z').toISOString()).toBe('2026-12-21T01:30:00.000Z');
    expect(parseWhen('2026-12-20 19:30', 'America/Chicago').toISOString()).toBe('2026-12-21T01:30:00.000Z');
    expect(parseWhen('2027-07-04 19:30', 'America/Chicago').toISOString()).toBe('2027-07-05T00:30:00.000Z');
  });
  it('refuses ambiguous or invalid times', () => {
    expect(() => parseWhen('2026-12-20 19:30')).toThrow(/time zone/);
    expect(() => parseWhen('2026-12-20 19:30', 'Mars/Base')).toThrow(/IANA/);
    expect(() => parseWhen('2026-02-31 19:30', 'America/Chicago')).toThrow(/real date/);
    expect(() => parseWhen('next friday', 'America/Chicago')).toThrow(ManualEventError);
  });

  it('adds, lists and removes; the event then appears on the saved activity', async () => {
    const { agent, area } = await seeded();
    const aid = activityId(area.id, 'bar-trivia-night');
    await agent.post(`/api/feed/${aid}/respond`).send({ action: 'like' }).expect(200);
    const id = addManualEvent(ctx.db, base(area.key), ctx.places.now());
    expect(listEvents(ctx.db, { manualOnly: true })).toEqual([{ id, source: 'manual', area: area.key, activity: 'bar-trivia-night', title: 'Trivia at Pint House', startsAt: '2026-12-20T02:00:00.000Z', venue: 'Pint House' }]);
    const res = (await agent.get('/api/activities').expect(200)).body as ActivitiesResponse;
    expect(res.saved[0].events[0]).toMatchObject({ title: 'Trivia at Pint House', sourceUrl: 'https://pinthouse.example/trivia', source: 'manual' });
    expect(removeManualEvent(ctx.db, id)).toBe(true);
    expect(removeManualEvent(ctx.db, id)).toBe(false);
    expect(listEvents(ctx.db)).toEqual([]);
  });

  it('validates before writing anything', async () => {
    const { area } = await seeded();
    const now = ctx.places.now();
    const bad: [Partial<ReturnType<typeof base>>, RegExp][] = [
      [{ title: '  ' }, /title/],
      [{ url: 'javascript:alert(1)' }, /http/],
      [{ url: 'ftp://x.example' }, /http/],
      [{ startsAt: new Date('2020-01-01T00:00:00Z') }, /past/],
      [{ startsAt: new Date('nope') }, /Invalid/],
      [{ area: 'nowhere-zz' }, /No area/],
      [{ activity: 'not-a-thing' }, /no active/],
    ];
    for (const [over, msg] of bad) expect(() => addManualEvent(ctx.db, { ...base(area.key), ...over }, now), JSON.stringify(over)).toThrow(msg);
    expect(() => addManualEvent(ctx.db, { ...base(area.key), endsAt: new Date('2026-12-19T00:00:00Z') }, now)).toThrow(/before the start/);
    expect(listEvents(ctx.db)).toEqual([]);
  });

  it('only hand-added events can be removed by id', async () => {
    const { area } = await seeded();
    await importFeed(ctx.db, feed(area.key), { now: () => ctx.places.now(), fetchImpl: fetchOf(ics(vev('e1', 'Feed event', '20261220T020000Z'))) });
    const id = listEvents(ctx.db)[0].id;
    expect(removeManualEvent(ctx.db, id)).toBe(false);
    expect(listEvents(ctx.db)).toHaveLength(1);
  });

  it('survives a Ticketmaster refresh (which only manages its own events)', async () => {
    const { area } = await seeded();
    addManualEvent(ctx.db, { ...base(area.key), activity: 'stand-up-comedy-show' }, ctx.places.now());
    const { EventsService, DEFAULT_EVENTS_CONFIG } = await import('../server/events/service.ts');
    const svc = new EventsService(ctx.db, { source: 'ticketmaster', searchEvents: async () => [] }, { ...DEFAULT_EVENTS_CONFIG, requestSpacingMs: 0 }, () => ctx.places.now());
    await svc.refreshArea(area.id);
    expect(listEvents(ctx.db, { manualOnly: true })).toHaveLength(1);
  });
});
