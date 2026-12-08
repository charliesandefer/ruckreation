# Ruckreation

Ruckreation matches you to local activities, restaurants and recreation, one card at a time.

**Stage 1 of 4 (this stage):** accounts, onboarding, and the app shell with a working Profile/Settings tab. Discover and Activities are placeholders until Stage 2 brings in real place data.

## Stack, and why

| Layer   | Choice | Why |
| ------- | ------ | --- |
| Runtime | Node 24+ (built on 26), TypeScript run directly by Node's type stripping | No compile step for the server, and no native add-ons to build. |
| API     | Express 5, zod for validation | Small and well known. Async errors reach the error handler without wrappers. |
| DB      | SQLite through Node's built-in `node:sqlite`, with plain SQL migrations | A single file, nothing to set up, and it runs anywhere Node runs. The schema is ordinary relational SQL, so moving to Postgres later is a driver swap and not a redesign. |
| Auth    | Email + password hashed with scrypt (`node:crypto`); server-side sessions in an httpOnly cookie | Real accounts that can be revoked. No third-party auth service to configure. |
| Client  | React 19, React Router, Vite; plain CSS | A mobile-first single-page app. Express serves the built files in production. |
| PWA     | Web manifest plus icons | Installable to a home screen; works in any phone or desktop browser. |
| Tests   | Vitest + Supertest (API), Playwright (browser end-to-end) | |

## Setup

Requires **Node 24 or newer** (`node -v`).

```bash
npm install
```

To run the end-to-end tests the first time, you also need Playwright's browser:

```bash
npx playwright install chromium
```

## Run it

Development, with the API on :3001 and Vite on :5173 (Vite proxies `/api` and `/uploads`):

```bash
npm run dev
```

Then open http://localhost:5173. The database and uploads are created under `data/` on first run.

Production-style, one process on :3001 that serves both the API and the built client:

```bash
npm run build
```

```bash
SECURE_COOKIES=false npm start
```

`SECURE_COOKIES=false` is only for trying the production build over plain `http://localhost`. Behind HTTPS, leave it unset (it defaults to secure in production).

On a phone on the same Wi-Fi network, geolocation needs HTTPS (browsers only allow it on secure origins, `localhost` excepted). Over plain HTTP the app falls back to the typed-city flow, which is the intended behavior when location is unavailable.

## Tests

API tests for auth, hashing, onboarding and settings persistence, and avatars (fast, in-memory DB):

```bash
npm test
```

Browser end-to-end tests. These build the app, start it on :3100 against a throwaway database, then run the full sign-up → onboarding → settings → log out/in flow, plus the device-location flow:

```bash
npm run test:e2e
```

Type-check:

```bash
npm run typecheck
```

## Environment variables

All are optional; see `.env.example`. The server reads them from the real environment and does not load `.env` files itself.

| Variable         | Default               | Meaning |
| ---------------- | --------------------- | ------- |
| `PORT`           | `3001`                | API port (and the whole app in production). |
| `CLIENT_PORT`    | `5173`                | Vite dev server port. |
| `DATABASE_FILE`  | `data/ruckreation.db` | SQLite file. |
| `UPLOAD_DIR`     | `data/uploads`        | Where profile pictures are stored. |
| `SECURE_COOKIES` | `true` in production  | Adds `Secure` to the session cookie. |
| `NODE_ENV`       |                       | `production` serves `dist/client` and turns on secure cookies. |

## Layout

```
server/
  index.ts            entry point: reads env, opens DB, starts Express
  app.ts              createApp(): middleware, routes, error handling (tests use this directly)
  db.ts               opens SQLite, runs migrations/*.sql in order, seeds categories
  migrations/         001_init.sql: the schema
  passwords.ts        scrypt hash/verify
  sessions.ts         session tokens, cookie, auth middleware
  profiles.ts         profile reads and writes, onboarding completeness
  cities.ts           US city search over a bundled GeoNames list
  routes/             auth.ts, profile.ts
  validation.ts       zod schemas for every request body
shared/constants.ts   categories, activity levels, age ranges, budgets, API types
client/src/           React app (pages/, components/)
tests/                Vitest API tests
e2e/                  Playwright browser tests
```

## API (Stage 1)

| Method | Path | Notes |
| ------ | ---- | ----- |
| POST | `/api/auth/signup` | `{ email, password, displayName }`. Sets the session cookie. |
| POST | `/api/auth/login` | `{ email, password }` |
| POST | `/api/auth/logout` | Deletes the session server-side. |
| GET | `/api/auth/me` | `{ user, profile }`, or 401 |
| GET / PATCH | `/api/profile` | PATCH any of `displayName, hasChildren, childAgeRanges, activityLevel, budgetLevel` |
| PUT | `/api/profile/location` | `{ mode: 'device', latitude, longitude }` or `{ mode: 'city', city, state }` |
| PUT | `/api/profile/preferences` | `{ ratings: { [categorySlug]: 0..4 } }`. A partial upsert. |
| POST | `/api/profile/onboarding/complete` | 409 with what's missing if anything is |
| POST / DELETE | `/api/profile/avatar` | multipart field `avatar`, 5 MB max, PNG/JPEG/GIF/WebP |
| GET | `/api/cities?q=` | US city autocomplete |
| GET | `/api/categories` | The category list |

Errors are always `{ error: string, fields?: { [field]: message } }`.

## Data model

- **users**: `email` (unique, case-insensitive), `password_hash` (`scrypt$N$r$p$salt$hash`, so the cost can be raised later without breaking existing hashes).
- **sessions**: `id` is the SHA-256 of the cookie token, so a copy of the database can't be used to sign in. 30-day expiry, renewed when used.
- **profiles**: one row per user, holding `display_name`, `avatar_path`, `location_mode` (`device`/`city`), `latitude`/`longitude`, `city_name`/`city_state`, `has_children`, `activity_level`, `budget_level` (1–4), `onboarding_completed_at`. Unset answers are NULL, which is how onboarding knows where to resume.
- **profile_child_age_ranges**: one row for each (user, age range).
- **categories**: slug, name and sort order, seeded from `shared/constants.ts`. It's a real table, so later stages can reference categories by foreign key (businesses, activities) and add or retire one (`active`) without a migration.
- **user_category_preferences**: one row for each (user, category, rating 0–4).

New tables go in `server/migrations/002_*.sql`, and so on. Each file runs once, in order, inside a transaction.

## Assumptions and decisions not covered by the brief

- **Project location.** This is its own repository at `~/Desktop/Ruckreation`, not inside another project.
- **Display name** is collected on the sign-up form (it's needed for anything social), not as an onboarding step. Onboarding has four screens: Location → Household + activity level → Interests → Budget.
- **Kids' ages** use five age-range chips (Under 2, 2–4, 5–8, 9–12, 13–17) rather than free text, because ranges are easier to match against later. "Yes, I have kids" requires at least one range, and switching to "No" clears them.
- **Every category must be rated** to finish onboarding. Nothing is pre-filled, so a 0 is always a deliberate "not for me".
- **Onboarding saves as it goes.** Each screen is saved when you press Continue. If you leave and come back (even on another device), you resume at the first incomplete screen. The rest of the app stays unreachable until onboarding is complete.
- **Device location ("live coordinates").** In device mode, the app asks for a fresh position each time it opens and stores it. If that fails, the last known position stays. There is no continuous background tracking.
- **City location.** Search and storage use a bundled GeoNames list of about 17k US places (more than 1,000 people each, from the `cities.json` package, CC BY 4.0). The server re-resolves the city you pick, so stored coordinates always come from the dataset and never from the client. The list has no population data, so a hand-picked set of about 100 large cities ranks first among equal matches; otherwise "Austin" would list Austin, AR before Austin, TX. Stage 2 could replace this with Google Places Autocomplete.
- **Profile pictures** are stored on local disk (`UPLOAD_DIR`) under random filenames. The file type is checked from the file's bytes, not the client's claimed content type. Replacing or removing a picture deletes the old file. Any URL is publicly readable by whoever has it, which suits avatars that will be shown socially. For hosting, use a persistent disk or move this to object storage (S3/R2).
- **Security scope for v1.** CSRF protection relies on `SameSite=Lax` cookies plus JSON bodies, and there's no separate CSRF token. Login gives the same generic error and roughly the same timing whether or not the account exists. There is **no rate limiting** on login or signup yet; add it before a public launch. As the brief allowed, there's no email verification or password reset.
- **Changing email or password, and deleting an account,** are not in Settings, because the brief listed only the onboarding fields plus the profile picture.
- **Hosting.** Nothing is deployed. Any host that runs Node 24+ with a persistent disk works as-is (Fly.io, Render, Railway, a VPS). Serverless or ephemeral-disk hosts would need Postgres and object storage first.
