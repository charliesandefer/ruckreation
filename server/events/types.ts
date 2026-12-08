export interface RawEvent {
  sourceEventId: string;
  title: string;
  /** ISO 8601, UTC. */
  startsAt: string;
  endsAt: string | null;
  venueName: string | null;
  sourceUrl: string;
}

export interface EventSearch {
  latitude: number;
  longitude: number;
  radiusMiles: number;
  /** Source-side category names, matched against any level (segment, genre, ...). */
  classifications: string[];
  from: Date;
  to: Date;
  size: number;
}

export interface EventsClient {
  /** Which provider these events came from; stored on each event and shown to users. */
  readonly source: string;
  searchEvents(req: EventSearch): Promise<RawEvent[]>;
}
