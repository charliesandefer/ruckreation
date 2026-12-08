import type { EventSearch, EventsClient, RawEvent } from './types.ts';

/**
 * Invented events for local development and tests only (EVENTS_PROVIDER=fake). Never used
 * unless asked for explicitly, and the source link points at example.com.
 */
export class FakeEventsClient implements EventsClient {
  readonly source = 'fake';
  async searchEvents(req: EventSearch): Promise<RawEvent[]> {
    const key = req.classifications.join('-').toLowerCase().replace(/[^a-z]+/g, '-');
    return [3, 9, 20].map((days, i) => ({
      sourceEventId: `fake-${key}-${i}`,
      title: `Demo ${req.classifications[0]} event ${i + 1}`,
      startsAt: new Date(req.from.getTime() + days * 86_400_000).toISOString(),
      endsAt: null,
      venueName: 'Demo Venue',
      sourceUrl: `https://example.com/demo-events/${key}-${i}`,
    }));
  }
}
