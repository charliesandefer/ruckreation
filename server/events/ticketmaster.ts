import type { EventSearch, EventsClient, RawEvent } from './types.ts';

const BASE = 'https://app.ticketmaster.com/discovery/v2/events.json';
const GEOHASH_CHARS = '0123456789bcdefghjkmnpqrstuvwxyz';

/** Ticketmaster's recommended location parameter (latlong is deprecated). */
export function geohash(latitude: number, longitude: number, precision = 9): string {
  let latLo = -90;
  let latHi = 90;
  let lonLo = -180;
  let lonHi = 180;
  let hash = '';
  let bits = 0;
  let ch = 0;
  let even = true;
  while (hash.length < precision) {
    if (even) {
      const mid = (lonLo + lonHi) / 2;
      if (longitude >= mid) {
        ch = (ch << 1) | 1;
        lonLo = mid;
      } else {
        ch <<= 1;
        lonHi = mid;
      }
    } else {
      const mid = (latLo + latHi) / 2;
      if (latitude >= mid) {
        ch = (ch << 1) | 1;
        latLo = mid;
      } else {
        ch <<= 1;
        latHi = mid;
      }
    }
    even = !even;
    if (++bits === 5) {
      hash += GEOHASH_CHARS[ch];
      bits = 0;
      ch = 0;
    }
  }
  return hash;
}

interface TmEvent {
  id?: string;
  name?: string;
  url?: string;
  dates?: { start?: { dateTime?: string }; end?: { dateTime?: string }; status?: { code?: string } };
  _embedded?: { venues?: { name?: string }[] };
}

const isHttp = (u: unknown): u is string => typeof u === 'string' && /^https?:\/\//i.test(u);
const isoOrNull = (s: unknown) => {
  if (typeof s !== 'string') return null;
  const d = new Date(s);
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
};

/** Turn one Ticketmaster event into ours; null for anything unusable (no exact time, cancelled, no link). */
export function parseTicketmasterEvent(e: TmEvent): RawEvent | null {
  const startsAt = isoOrNull(e.dates?.start?.dateTime);
  const status = e.dates?.status?.code;
  if (!e.id || !e.name || !startsAt || !isHttp(e.url)) return null;
  if (status === 'cancelled' || status === 'canceled') return null;
  return {
    sourceEventId: e.id,
    title: e.name.trim().slice(0, 200),
    startsAt,
    endsAt: isoOrNull(e.dates?.end?.dateTime),
    venueName: e._embedded?.venues?.[0]?.name?.trim() || null,
    sourceUrl: e.url,
  };
}

export class TicketmasterError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

/**
 * Ticketmaster Discovery API v2. The API only accepts its key as a query parameter, so the URL
 * is never logged and error messages carry the status code only.
 */
export class TicketmasterClient implements EventsClient {
  readonly source = 'ticketmaster';
  readonly #key: string;
  readonly #fetch: typeof fetch;
  constructor(apiKey: string, fetchImpl: typeof fetch = fetch) {
    this.#key = apiKey;
    this.#fetch = fetchImpl;
  }

  async searchEvents(req: EventSearch): Promise<RawEvent[]> {
    const q = new URLSearchParams({
      apikey: this.#key,
      geoPoint: geohash(req.latitude, req.longitude),
      radius: String(Math.round(req.radiusMiles)),
      unit: 'miles',
      classificationName: req.classifications.join(','),
      startDateTime: req.from.toISOString().replace(/\.\d{3}Z$/, 'Z'),
      endDateTime: req.to.toISOString().replace(/\.\d{3}Z$/, 'Z'),
      sort: 'date,asc',
      size: String(req.size),
      locale: '*',
    });
    const res = await this.#fetch(`${BASE}?${q}`, { headers: { Accept: 'application/json' }, signal: AbortSignal.timeout(15_000) });
    if (res.status === 429) throw new TicketmasterError(429, 'Ticketmaster rate limit reached (HTTP 429)');
    if (!res.ok) throw new TicketmasterError(res.status, `Ticketmaster returned HTTP ${res.status}`);
    const body = (await res.json()) as { _embedded?: { events?: TmEvent[] } };
    const out: RawEvent[] = [];
    for (const e of body._embedded?.events ?? []) {
      const parsed = parseTicketmasterEvent(e);
      if (parsed) out.push(parsed);
    }
    return out;
  }
}
