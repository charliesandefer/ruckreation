import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import request from 'supertest';
import { openDatabase, type DB } from '../server/db.ts';
import { createApp } from '../server/app.ts';
import { CATEGORIES } from '../shared/constants.ts';

export interface TestContext {
  db: DB;
  app: ReturnType<typeof createApp>;
  uploadDir: string;
  cleanup: () => void;
}

/** A fresh app on an in-memory database and a throwaway upload folder. */
export function makeApp(): TestContext {
  const db = openDatabase(':memory:');
  const uploadDir = mkdtempSync(join(tmpdir(), 'ruck-uploads-'));
  const app = createApp({ db, uploadDir });
  return {
    db,
    app,
    uploadDir,
    cleanup: () => {
      db.close();
      rmSync(uploadDir, { recursive: true, force: true });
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

// Smallest valid images, for avatar uploads.
export const PNG_1PX = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64',
);
export const GIF_1PX = Buffer.from('R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7', 'base64');
