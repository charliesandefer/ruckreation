import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import request from 'supertest';
import { openDatabase, type DB } from '../server/db.ts';
import { createApp } from '../server/app.ts';
import { DEFAULT_CONFIG, type PlacesConfig } from '../server/places/config.ts';
import { PlacesService } from '../server/places/service.ts';
import type { Mailer } from '../server/mailer.ts';
import type { AuthLimits } from '../server/rateLimit.ts';
import type { PlacesClient } from '../server/places/types.ts';
import { CATEGORIES } from '../shared/constants.ts';

export interface TestContext {
  db: DB;
  app: ReturnType<typeof createApp>;
  uploadDir: string;
  photoDir: string;
  places: PlacesService;
  /** Move the service's clock (used for refresh schedules and monthly caps). */
  setNow: (d: Date) => void;
  cleanup: () => void;
}

export interface MakeAppOptions {
  client?: PlacesClient | null;
  config?: Partial<PlacesConfig>;
  now?: Date;
  mailer?: Mailer | null;
  appUrl?: string | null;
  authLimits?: AuthLimits;
}

/** A fresh app on an in-memory database and throwaway upload/photo folders. */
export function makeApp(opts: MakeAppOptions = {}): TestContext {
  const db = openDatabase(':memory:');
  const uploadDir = mkdtempSync(join(tmpdir(), 'ruck-uploads-'));
  const photoDir = mkdtempSync(join(tmpdir(), 'ruck-photos-'));
  let now = opts.now ?? new Date('2026-12-08T12:00:00Z');
  const places = new PlacesService(db, opts.client ?? null, { ...DEFAULT_CONFIG, ...opts.config }, () => now);
  const app = createApp({ db, uploadDir, photoDir, places, mailer: opts.mailer, appUrl: opts.appUrl, authLimits: opts.authLimits });
  return {
    db,
    app,
    uploadDir,
    photoDir,
    places,
    setNow: (d) => {
      now = d;
    },
    cleanup: () => {
      db.close();
      rmSync(uploadDir, { recursive: true, force: true });
      rmSync(photoDir, { recursive: true, force: true });
    },
  };
}

let n = 0;
export const uniqueEmail = () => `user${++n}-${Date.now()}@example.com`;

/** Sign up and return a cookie-carrying agent. */
export async function signedInAgent(ctx: TestContext, email = uniqueEmail(), password = 'correct horse') {
  const agent = request.agent(ctx.app);
  const res = await agent.post('/api/auth/signup').send({ email, password, displayName: 'Test User' });
  if (res.status !== 201) throw new Error(`signup failed: ${res.status} ${JSON.stringify(res.body)}`);
  return { agent, email, password, me: res.body };
}

export const allRatings = (rating = 3) => Object.fromEntries(CATEGORIES.map((c) => [c.slug, rating]));

/** A signed-up user who has finished onboarding in Austin, TX. */
export async function onboardedAgent(
  ctx: TestContext,
  opts: { ratings?: Record<string, number>; budget?: number; city?: { city: string; state: string } } = {},
) {
  const user = await signedInAgent(ctx);
  const { agent } = user;
  await agent.put('/api/profile/location').send({ mode: 'city', ...(opts.city ?? { city: 'Austin', state: 'TX' }) }).expect(200);
  await agent.patch('/api/profile').send({ hasChildren: false, activityLevel: 'moderate', budgetLevel: opts.budget ?? 2 }).expect(200);
  await agent.put('/api/profile/preferences').send({ ratings: { ...allRatings(3), ...opts.ratings } }).expect(200);
  await agent.post('/api/profile/onboarding/complete').expect(200);
  return user;
}

/** Wait for any background ingestion to finish. */
export async function settle(ctx: TestContext) {
  for (let i = 0; i < 500 && ctx.places.inFlight.size > 0; i++) await new Promise((r) => setTimeout(r, 10));
  if (ctx.places.inFlight.size) throw new Error('ingestion did not finish');
}

// Smallest valid images, for avatar uploads.
export const PNG_1PX = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64',
);
export const GIF_1PX = Buffer.from('R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7', 'base64');
