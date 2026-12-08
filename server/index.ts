import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { openDatabase } from './db.ts';
import { createApp } from './app.ts';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const isProd = process.env.NODE_ENV === 'production';

const port = Number(process.env.PORT ?? 3001);
const dbFile = resolve(root, process.env.DATABASE_FILE ?? 'data/ruckreation.db');
const uploadDir = resolve(root, process.env.UPLOAD_DIR ?? 'data/uploads');
const secureCookies = process.env.SECURE_COOKIES ? process.env.SECURE_COOKIES === 'true' : isProd;

const db = openDatabase(dbFile);
const app = createApp({
  db,
  uploadDir,
  clientDir: isProd ? join(root, 'dist/client') : undefined,
  secureCookies,
});

app.listen(port, () => {
  console.log(`Ruckreation API on http://localhost:${port} (${isProd ? 'production' : 'development'})`);
});
