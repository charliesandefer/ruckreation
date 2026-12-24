import { defineConfig, devices } from '@playwright/test';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const PORT = 3100;
const dataDir = join(tmpdir(), `ruckreation-e2e-${process.pid}`);

// Runs the production build against a throwaway database.
export default defineConfig({
  testDir: 'e2e',
  timeout: 60_000,
  fullyParallel: false,
  reporter: 'list',
  use: {
    baseURL: `http://localhost:${PORT}`,
    ...devices['Pixel 7'],
    trace: 'retain-on-failure',
  },
  webServer: {
    command: 'npm run build && node server/index.ts',
    url: `http://localhost:${PORT}/api/health`,
    reuseExistingServer: false,
    timeout: 120_000,
    env: {
      NODE_ENV: 'production',
      SECURE_COOKIES: 'false',
      PORT: String(PORT),
      DATABASE_FILE: join(dataDir, 'e2e.db'),
      UPLOAD_DIR: join(dataDir, 'uploads'),
      PHOTO_CACHE_DIR: join(dataDir, 'place-photos'),
      // Invented demo businesses, so browser tests never call Google.
      PLACES_PROVIDER: 'fake',
      PLACES_SCHEDULER: 'off',
      PLACES_MAX_NEW_AREAS_PER_DAY: '50', // several specs open different cities; the real default is 3 a day
      AUTH_RATE_LIMIT: 'off', // many sign-ups from one address
      INVITE_ONLY: 'off', // the shared specs sign up freely; invites are covered by tests/invites.test.ts

      // Invented demo events (labelled as such), so event attendance can be tried without a source.
      EVENTS_PROVIDER: 'fake',
      EVENTS_REQUEST_SPACING_MS: '0',
    },
  },
});
