import type { DB } from '../db.ts';
import { transaction } from '../db.ts';
import type { PlacesConfig } from './config.ts';
import { FakePlacesClient } from './fake.ts';
import { GooglePlacesClient } from './google.ts';
import type { PhotoResult, PlacesClient, RawPlace, SearchRequest } from './types.ts';

export class QuotaError extends Error {}

/**
 * Wraps a Places client with request counters and hard monthly caps, so a bug or a burst of
 * traffic can never bill past what you configured. `client` is null when no provider is set up.
 */
export class PlacesService {
  readonly db: DB;
  readonly client: PlacesClient | null;
  readonly config: PlacesConfig;
  readonly now: () => Date;
  /** Area ids currently being ingested, so concurrent triggers don't double-spend. */
  readonly inFlight = new Set<number>();

  constructor(db: DB, client: PlacesClient | null, config: PlacesConfig, now: () => Date = () => new Date()) {
    this.db = db;
    this.client = client;
    this.config = config;
    this.now = now;
  }

  get available(): boolean {
    return this.client !== null;
  }

  usage(kind: string, period: string): number {
    const r = this.db.prepare('SELECT count FROM places_api_usage WHERE period = ? AND kind = ?').get(period, kind) as
      | { count: number }
      | undefined;
    return r?.count ?? 0;
  }

  /** Count one request against a cap *before* making it (conservative: failures still count). */
  reserve(kind: string, period: string, cap: number) {
    transaction(this.db, () => {
      if (this.usage(kind, period) >= cap) throw new QuotaError(`Monthly ${kind} cap of ${cap} reached for ${period}`);
      this.db
        .prepare(
          `INSERT INTO places_api_usage (period, kind, count) VALUES (?, ?, 1)
           ON CONFLICT(period, kind) DO UPDATE SET count = count + 1`,
        )
        .run(period, kind);
    });
  }

  /** Counts a daily or other counter that has its own check (no cap enforced here). */
  bump(kind: string, period: string) {
    this.db
      .prepare(
        `INSERT INTO places_api_usage (period, kind, count) VALUES (?, ?, 1)
         ON CONFLICT(period, kind) DO UPDATE SET count = count + 1`,
      )
      .run(period, kind);
  }

  month(): string {
    return this.now().toISOString().slice(0, 7);
  }

  day(): string {
    return this.now().toISOString().slice(0, 10);
  }

  async searchText(req: SearchRequest): Promise<RawPlace[]> {
    if (!this.client) throw new Error('No Places provider configured');
    this.reserve('search', this.month(), this.config.monthlySearchCap);
    return this.client.searchText(req);
  }

  async getPhoto(photoName: string, maxWidthPx: number): Promise<PhotoResult> {
    if (!this.client) throw new Error('No Places provider configured');
    this.reserve('photo', this.month(), this.config.monthlyPhotoCap);
    return this.client.getPhoto(photoName, maxWidthPx);
  }
}

export function createPlacesService(db: DB, config: PlacesConfig): PlacesService {
  let client: PlacesClient | null = null;
  if (config.provider === 'fake') client = new FakePlacesClient();
  else if (config.apiKey) client = new GooglePlacesClient(config.apiKey);
  return new PlacesService(db, client, config);
}
