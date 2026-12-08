import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { openDatabase } from './db.ts';
import { createApp } from './app.ts';
import { loadPlacesConfig } from './places/config.ts';
import { startScheduler } from './places/ingest.ts';
import { loadFeedConfig, startFeedScheduler } from './events/feeds.ts';
import { createMailer } from './mailer.ts';
import { DEFAULT_AUTH_LIMITS } from './rateLimit.ts';
import { createEventsService, loadEventsConfig, startEventsScheduler } from './events/service.ts';
import { createPlacesService } from './places/service.ts';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const isProd = process.env.NODE_ENV === 'production';

const port = Number(process.env.PORT ?? 3001);
const dbFile = resolve(root, process.env.DATABASE_FILE ?? 'data/ruckreation.db');
const uploadDir = resolve(root, process.env.UPLOAD_DIR ?? 'data/uploads');
const photoDir = resolve(root, process.env.PHOTO_CACHE_DIR ?? 'data/place-photos');
const secureCookies = process.env.SECURE_COOKIES ? process.env.SECURE_COOKIES === 'true' : isProd;

const db = openDatabase(dbFile);
const config = loadPlacesConfig();
const places = createPlacesService(db, config);

if (config.provider === 'fake') console.warn('[places] PLACES_PROVIDER=fake: showing invented demo businesses, not Google data');
else if (!places.available) console.warn('[places] GOOGLE_PLACES_API_KEY is not set: Discover will report that activity data is unavailable');

const events = createEventsService(db, loadEventsConfig());
if (events.config.provider === 'fake') console.warn('[events] EVENTS_PROVIDER=fake: showing invented demo events, not Ticketmaster data');

const feedFile = resolve(root, process.env.EVENT_FEEDS_FILE ?? 'event-feeds.json');
const { feeds, errors: feedErrors } = loadFeedConfig(feedFile);
for (const e of feedErrors) console.warn(`[events] ${feedFile}: ${e}`);

const mailer = createMailer();
const appUrl = process.env.APP_URL?.trim() || (isProd ? null : `http://localhost:${process.env.CLIENT_PORT ?? 5173}`);
if (!mailer) console.warn('[auth] SMTP_URL is not set: password reset emails cannot be sent');
else if (!appUrl) console.warn('[auth] APP_URL is not set: password reset emails cannot be sent');

const app = createApp({
  db,
  uploadDir,
  places,
  events,
  photoDir,
  clientDir: isProd ? join(root, 'dist/client') : undefined,
  secureCookies,
  mailer,
  appUrl,
  authLimits: process.env.AUTH_RATE_LIMIT === 'off' ? undefined : DEFAULT_AUTH_LIMITS,
});

if (places.available && config.schedulerEnabled) startScheduler(places);
if (events.available && config.schedulerEnabled) startEventsScheduler(events);
if (feeds.length && config.schedulerEnabled) startFeedScheduler(db, feeds);

app.listen(port, () => {
  console.log(`Ruckreation API on http://localhost:${port} (${isProd ? 'production' : 'development'})`);
});
