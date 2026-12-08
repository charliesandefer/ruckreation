import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { openDatabase } from './db.ts';
import { createApp } from './app.ts';
import { loadPlacesConfig } from './places/config.ts';
import { startScheduler } from './places/ingest.ts';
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

const app = createApp({
  db,
  uploadDir,
  places,
  photoDir,
  clientDir: isProd ? join(root, 'dist/client') : undefined,
  secureCookies,
});

if (places.available && config.schedulerEnabled) startScheduler(places);

app.listen(port, () => {
  console.log(`Ruckreation API on http://localhost:${port} (${isProd ? 'production' : 'development'})`);
});
