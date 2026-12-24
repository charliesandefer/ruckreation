# Ruckreation

Ruckreation matches you to local activities, restaurants and recreation, one card at a time.

## What v1 ships with

Four stages, all built and tested:

1. **Accounts and onboarding.** Email and password sign-up (scrypt hashes, server-side sessions), a short onboarding (location from the device or a typed US city, household and activity level, budget, and a 0-5 rating of 12 interest categories), and a Profile tab to change all of it plus a profile picture.
2. **Discover.** A swipeable feed of one activity card at a time, ranked per user from real businesses near them (Google Places: ids and coordinates stored server-side, business details looked up live, key never reaches the browser). Ranking blends the user's category interests, distance, budget fit, and what they've liked and rated. Like, pass, or "already done it".
3. **Activities.** Saved and Completed lists. Completing an activity (or marking "done it" on Discover) prompts for 1-5 stars and "would you try something like this again?", both editable later and both feeding the ranking. Each item lists the real businesses (with a link) and upcoming events. Events come from public calendar feeds, hand-added events, or optionally Ticketmaster (see "Events").
4. **Social, kept small.** Ratings are public by default with a per-rating privacy switch, and each activity has a detail page with a Ruckreation community rating, shown separately from Google's. Users can say they're going to an event; the event page lists who's going (name and picture), and Discover cards show "N people planning to attend" when someone has.

5. **Launch groundwork.** Password reset, account deletion, email verification, user reports with an operator CLI, draft Privacy and Terms pages, a Dockerfile, and a backup command (see the sections at the end and `docs/DEPLOY.md`).

**Deliberately not in v1:** following or friends, activity feeds, notifications, comments or messages, browsing all ratings or all attendees outside a specific activity or event, and an admin UI (events are added with `npm run events`, moderation with `npm run moderation`).

**Still yours to decide before launch:**
- Whether you're comfortable with what remains of the Google terms question (see "Google's terms"), and what live lookups will cost at your traffic.
- An SMTP account and `APP_URL` (needed for resets and verification).
- A host, with HTTPS (`SECURE_COOKIES=true`) and a persistent volume. The Dockerfile has never been built here (no Docker on the dev machine), so test it first.
- Filling in the placeholders in `client/src/legal.ts`, having a lawyer review the pages, then setting `LEGAL_DRAFT = false`.
- Real calendar feed URLs, Ticketmaster's terms if you turn it on, and a Google billing alert.

## Stack, and why

| Layer   | Choice | Why |
| ------- | ------ | --- |
| Runtime | Node 24+ (built on 26), TypeScript run directly by Node's type stripping | No compile step for the server, and no native add-ons to build. |
| API     | Express 5, zod for validation | Small and well known. Async errors reach the error handler without wrappers. |
| DB      | SQLite through Node's built-in `node:sqlite`, with plain SQL migrations | A single file, nothing to set up, and it runs anywhere Node runs. The schema is ordinary relational SQL, so moving to Postgres later is a driver swap and not a redesign. |
| Auth    | Email + password hashed with scrypt (`node:crypto`); server-side sessions in an httpOnly cookie | Real accounts that can be revoked. No third-party auth service to configure. |
| Client  | React 19, React Router, Vite; plain CSS | A mobile-first single-page app. Express serves the built files in production. |
| PWA     | Web manifest plus icons | Installable to a home screen; works in any phone or desktop browser. |
| Places  | Google Places API (New): Text Search + Place Details, called only from the server | The key never reaches the browser. Only place ids and coordinates are stored; details are looked up live. |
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

Stage 2 variables (put them in `.env`; the npm scripts load it automatically):

| Variable                      | Default                 | Meaning |
| ----------------------------- | ----------------------- | ------- |
| `GOOGLE_PLACES_API_KEY`       | none (**required** for real data) | Google Cloud key with **Places API (New)** enabled. Restrict it to that API. Server-side only. |
| `PLACES_PROVIDER`             | `google`                | `fake` swaps in invented "Demo ..." businesses so everything runs with no key. Dev and tests only. |
| `PLACES_REFRESH_DAYS`         | `25`                    | Re-fetch a city when its data is this old (and it has had recent users). Keep it below `PLACES_RETENTION_DAYS` (30) or places expire before they refresh. |
| `PLACES_ACTIVE_WINDOW_DAYS`   | `14`                    | Only cities with a user in the last N days are refreshed on schedule. |
| `PLACES_SEARCH_RADIUS_M`      | `30000`                 | How far around the city center to look (Google caps this at 50000). |
| `PLACES_MONTHLY_SEARCH_CAP`   | `900`                   | Hard stop on Text Search requests per calendar month (UTC). Keeps you inside the free tier. |
| `PLACES_MONTHLY_DETAILS_CAP`  | `900`                   | Hard stop on live business lookups per month (about one per card shown). |
| `PLACES_DETAILS_RATINGS`      | on                      | `off` skips Google's rating and website in lookups (cheaper tier; cards then show no rating). |
| `PLACES_DETAIL_PLACES`        | `3`                     | Businesses looked up live on an activity's detail page. |
| `PLACES_MIN_REVIEWS`          | `3`                     | A Google listing needs at least this many reviews to count as a real business for an activity. |
| `PLACES_MIN_RATING`           | `3.5`                   | Listings rated below this are left out. |
| `PLACE_MISMATCH_HIDE_AFTER`   | `2`                     | A business that this many different people mark "doesn't match this activity" is hidden for everyone (the first person's report hides it just for them). |
| `PLACES_MAX_NEW_AREAS_PER_DAY`| `3`                     | Brand-new cities a user's first visit may trigger per day. |
| `PLACES_RETENTION_DAYS`       | `30`                    | Delete a business not refreshed in this long (see "Google's terms" below). |
| `PLACES_SCHEDULER`            | on                      | `off` disables the background refresh job. |
| `FEED_MAX_DISTANCE_KM`        | `40`                    | Farthest activity the feed will show (about 25 miles). |
| `INVITE_ONLY`                 | on                      | Sign-up needs an invite code. `off` opens sign-up to anyone (tests and public launch). |

## Places data (Stage 2)

### Seeding and refreshing a city

```bash
# Put your key in .env first:  GOOGLE_PLACES_API_KEY=...
npm run places -- seed "Austin, TX"   # fetch one city now (44 Text Search requests)
npm run places -- refresh             # refresh every city that is due
npm run places -- status              # cities, last refresh, and Google requests used this month
```

You usually don't need the CLI. The first time a user opens Discover in a new area, the server fetches that area in the background (the page shows "Finding things to do near ..." and updates itself). After that a scheduled job (checked hourly, in the server process) refreshes any area that is older than `PLACES_REFRESH_DAYS` **and** had a user in the last `PLACES_ACTIVE_WINDOW_DAYS`. Areas nobody uses are never re-fetched, and their data is deleted after `PLACES_RETENTION_DAYS`.

To try the whole app with no key: `PLACES_PROVIDER=fake npm run dev`.

### How it works

1. **Areas.** A user's location (typed city or live coordinates) snaps to the nearest major city within 40 km (otherwise the nearest town of any size). All users in a metro share one cached data set, so Round Rock and Austin cost one fetch, not two.
2. **Ingestion** (`server/places/ingest.ts`). For each of the 44 templates in `ACTIVITY_CATALOG.md`: one Text Search (`"<search term> in Austin, TX"`, biased to a circle around the city center). The catalog's `[regional specialty]` placeholder becomes a per-city term (barbecue, cheesesteak, ...). Closed, unrated and out-of-radius places are dropped. Only each survivor's **place id and coordinates** are saved; everything else Google returned is discarded when the run ends.
3. **De-duplication** (`dedup.ts`). The same Google place id found by several searches collapses to one. Different listings with the same normalized name within about 100 m also collapse, keeping the one with more reviews.
4. **Ordering** (`rating.ts`). While a run is in memory, each place's rating is pulled toward a prior of 4.2 by 50 "reviews' worth of doubt": `(n*rating + 50*4.2) / (n + 50)`, and the five best places per activity are kept **in that order**. Only the order (`activity_places.position`) is saved, not the ratings.
5. **Live details** (`PlacesService.details` in `service.ts`). When a card or an activity page needs a business's name, rating or website, the server asks Google for that one place by id, for that one request. Nothing is saved (not in the database, on disk or in a cross-request cache; only identical lookups at the same instant share one request). If the lookup fails or the monthly cap is reached, the card still shows, naming no business.
6. **No Google photos, no trending.** Both were built on stored Google content (photos on disk, review-count history), so they were removed. Cards show our own stock photo for the activity instead (see "Activity photos").

### Matching and ranking (`server/ranking.ts`)

`score = 0.45 * preference + 0.20 * proximity + 0.30 * learned - budget penalty`

- **Preference** (0-1): the user's onboarding ratings for the activity's categories, half "best category" and half "average category".
- **Proximity** (0-1): 1 at the user, 0 at the max distance (40 km). The distance is to the featured business, which is picked for its stored listing order (best-reviewed first) *and* closeness. Nothing beyond the max distance is shown.
- **Budget:** a penalty of 0.08 x (levels over budget)^2. It is never a filter. The price shown is the catalog's typical cost tier (Google's price levels aren't stored).
- **Learned** (-1 to +1): from likes (+1), "done" (+1.25) and passes (-1), smoothed so one pass only nudges (a single pass moves a category by -0.25 of its range) while many passes in a category sink it. Both the activity's categories and the specific template count.
- **"Not for me" filter:** an activity is hidden if every one of its categories was rated 0, unless the user's likes show real interest in one of them (net two likes or more).
- **Never resurfaced:** liked, passed and "done" activities are excluded in the query.

**Reviews feed the ranking (Stage 3).** A completed activity with a rating and/or a would-try-again answer emits one `rating` signal (replacing the plain `done` signal). Its weight is `(stars + repeat) x 2`, where `stars = clamp((rating - 3) / 2, -1, 1)` (3 stars is neutral; unrated counts as +0.625) and `repeat` is +0.5 for yes and -0.75 for no. Examples: 5 stars + yes = +3, 3 stars + no = -1.5, 1 star + no = -3.5 (a like is +1, a pass -1). The weight goes to every category of the activity and to its template, so a great experience lifts similar activities and a bad one pushes them down. Editing a review changes the next feed immediately, since signals are recomputed from the database on every request. `tests/activities.test.ts` proves this end to end.

### Cost and quota

Google changes its pricing, and I could not confirm every SKU while building this. Check the pricing page for your own numbers before launch.

- **Searches (ingestion).** A Text Search that asks for `rating` is billed at the Enterprise tier (1,000 free per month when I last checked, then about $35 per 1,000). One refresh of one city is **44 searches**, about 53 per city per month at the 25-day default, so the free tier covers about **nineteen cities**. `PLACES_MONTHLY_SEARCH_CAP` (900) stops all searches at the cap; existing data stays, just stale.
- **Live lookups (cards).** Because business details aren't stored, **every card shown is one billed Place Details request**, and an activity page is up to `PLACES_DETAIL_PLACES` (3) more. With ratings on these are probably the Enterprise tier too, with a free allowance that a few dozen daily users will exhaust within days. `PLACES_MONTHLY_DETAILS_CAP` (900) is the hard stop: past it, cards show without a business name. This is the main cost of not storing data. Rough sizing: one user swiping 20 cards a day is about 600 lookups a month.
- **Cheaper mode.** `PLACES_DETAILS_RATINGS=off` asks only for name and address (a lower tier with a larger free allowance), and cards then show no Google rating.
- The CLI's `status` shows both counters. Set a Google Cloud budget alert and quota cap as a second line of defense.

### Google's terms (read this)

Google's Places terms allow storing **place IDs** (indefinitely) and **coordinates** (up to 30 consecutive days), and say not to cache other Places content. The app is now built to match that:

- **Stored:** `google_place_id`, `latitude`, `longitude`, when they were last refreshed, and the *order* of the best five places per activity. Coordinates are refreshed every 25 days and deleted after `PLACES_RETENTION_DAYS` (30) without a refresh.
- **Never stored:** names, addresses, ratings, review counts, price levels, photos, websites, or review-count history. Migration 010 drops those columns and the snapshot table (`tests/ingest.test.ts` fails if any come back).
- **Used and discarded:** during ingestion, ratings and review counts screen out poor listings and set the order; only the resulting ids and order are saved.
- **Live, per request:** name, address, rating, review count and website are fetched when a card or activity page needs them, shown, and not kept. Cards credit "Business info from Google Maps".
- **Not claimed:** the stored *order* is derived from ratings, and showing live results to many users is how the API is meant to be used, but I can't promise Google reads either point the way I do. The app is built to the published rules as I understand them; it is not a legal opinion or an agreement with Google. Google photos were dropped because they need per-photo author credits and caching rules of their own.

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
  routes/             auth.ts, profile.ts, feed.ts
  catalog.ts          parses ACTIVITY_CATALOG.md into activity_templates
  blurbs.ts           one-line description per template
  ranking.ts          the matching/ranking algorithm (pure functions)
  feed.ts             loads candidates and signals, builds the card, records responses
  places/             google.ts, fake.ts, ingest.ts, dedup.ts, rating.ts,
                      areas.ts, service.ts (request caps, live lookups), config.ts, terms.ts
ACTIVITY_CATALOG.md   the activity templates (edit this to add or change activities)
scripts/places.ts     operator CLI: seed / refresh / status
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
| GET | `/api/feed` | The user's next card, or `preparing` / `empty` / `unavailable` |
| POST | `/api/auth/forgot` | `{ email }`. Always 202 with the same message. Mails a one-hour link if the account exists |
| POST | `/api/auth/reset` | `{ token, password }`. Sets a new password once and signs the account out everywhere. 400 if the link is used, expired or unknown |
| DELETE | `/api/auth/account` | `{ password }`. Permanently deletes the account and all its data. 403 on a wrong password |
| GET | `/api/activities` | `{ saved, completed }`: each item has places (with distance and link), upcoming events and the user's review |
| POST | `/api/activities/:id/complete` | Saved to Completed. Optional `{ rating: 1-5, wouldRepeat: boolean, public: boolean }`. 409 if passed, 404 if never saved |
| PATCH | `/api/activities/:id/review` | Set or change `rating`, `wouldRepeat` and/or `public` on a completed activity (409 if not completed) |
| GET | `/api/activities/:id` | Activity detail: the community rating and public reviews (other users only), the viewer's own review, nearby businesses (looked up live from Google), events |
| GET | `/api/events/:id` | An event with its attendee count and attendees (id, display name, picture) |
| PUT | `/api/events/:id/attendance` | "I'm going". Idempotent. 409 for events that already happened |
| DELETE | `/api/events/:id/attendance` | Un-declare. Always allowed |
| POST | `/api/feed/:activityId/respond` | `{ action: 'like' \| 'pass' \| 'done' }`. Returns the next feed state. |

Errors are always `{ error: string, fields?: { [field]: message } }`.

## Data model

- **users**: `email` (unique, case-insensitive), `password_hash` (`scrypt$N$r$p$salt$hash`, so the cost can be raised later without breaking existing hashes).
- **sessions**: `id` is the SHA-256 of the cookie token, so a copy of the database can't be used to sign in. 30-day expiry, renewed when used.
- **profiles**: one row per user, holding `display_name`, `avatar_path`, `location_mode` (`device`/`city`), `latitude`/`longitude`, `city_name`/`city_state`, `has_children`, `activity_level`, `budget_level` (1–4), `onboarding_completed_at`. Unset answers are NULL, which is how onboarding knows where to resume.
- **profile_child_age_ranges**: one row for each (user, age range).
- **categories**: slug, name and sort order, seeded from `shared/constants.ts`. It's a real table, so later stages can reference categories by foreign key (businesses, activities) and add or retire one (`active`) without a migration.
- **user_category_preferences**: one row for each (user, category, rating 0–4).
- **activity_templates** / **activity_template_categories**: the catalog. A template's `id` is a slug of its name; keep it stable, because user history keys off it.
- **areas**: a cached city (`refresh_status`, `last_refreshed_at`, `last_active_at`).
- **places**: one Google business each: `google_place_id`, coordinates and when they were refreshed, nothing else.
- **activities**: a template in an area. **activity_places**: its best five businesses, as ids with a display order.
- **user_activity_responses**: (user, activity) -> `liked` or `passed`, plus `completed` ("already done" = liked + completed).
- **places_api_usage**: per-month request counters behind the caps.

New tables go in `server/migrations/002_*.sql`, and so on. Each file runs once, in order, inside a transaction.

## Assumptions and decisions not covered by the brief

**Stage 2**

- **Everything above under "Google's terms" and "Cost and quota"** is the main thing to review.
- **Not tested against live Google.** There was no API key in this environment, so the Google client is tested against mocked HTTP responses (headers, field mask, parsing, errors, the key never in URLs or sent to the image host) and the full app against the fake provider. Run one real `npm run places -- seed "Austin, TX"` and look at the cards before trusting it.
- **Descriptions are written here, not by Google.** Each template has a one-line description (`server/blurbs.ts`); the second sentence is built from the featured business's name, rating and review count. Google's editorial summaries would move every search into a pricier billing tier.
- **Activity = template x city.** One card per activity, featuring the best nearby business for it. Different users in the same city can see different businesses on the same card.
- **Weights and defaults are judgment calls** (listed above and in `ranking.ts`); `ranking.test.ts` pins their intended behavior, so retuning them is safe. The max distance (40 km) is a constant for now; settings can drive it later.
- **A pass is permanent**, like a like: the activity never comes back for that user in that city.
- **"Done" with no review counts as a slightly stronger like** (+1.25) until the user rates it.
- **One table.** Saved = liked and not completed; Completed = `completed = 1`. Discover's "Done it" lands in Completed and opens the same rating prompt; skipping it leaves the item unrated, with an "Add rating" button.
- **Both review answers are optional** and can be given or changed separately later.
- **Place links:** the business's own website when Google returned one (`websiteUri`, same billing tier as the fields already fetched, filled in at the next refresh or re-seed), otherwise its Google Maps page.
- **Events are upcoming only**, up to 10 per activity, and the section is hidden when there are none.
- **Edge cases:** if a user is farther than the max distance from every business, they see the empty state. A user in a very rural area snaps to the nearest town, which may be thin.
- **The feed is computed per request** (about 44 candidates, microseconds) rather than precomputed, so it always reflects the latest likes, passes and refreshes.
- **`ACTIVITY_CATALOG.md` is the source of truth.** It is read at startup; a bad row (unknown category, bad cost) stops the server with a clear error. Templates removed from the file are deactivated, not deleted.
- **`.env` loading:** the npm scripts pass `--env-file-if-exists=.env` to Node, so a `.env` file is read when you use `npm run dev|start|places`. (Stage 1's note that no `.env` is loaded no longer applies to those scripts.)

**Stage 1**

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

## Events (Stage 3)

Events are dated records attached to an activity in an area. They come from three sources, all optional and none needing an account with anyone:

1. **Calendar feeds** (`.ics`/webcal) that venues publish, listed in `event-feeds.json`.
2. **Hand-added events** from the `npm run events` command.
3. **Ticketmaster**, dormant unless `TICKETMASTER_API_KEY` is set (see the end of this section).

With none configured the Events section simply stays hidden. Nothing invented is ever shown (`EVENTS_PROVIDER=fake` is dev-only and labelled).

### Calendar feeds

`event-feeds.json` is a list of feeds. Each ties one public calendar to one activity in one area:

```json
[
  {
    "id": "cap-city-comedy",
    "name": "Cap City Comedy Club",
    "url": "https://example.com/calendar.ics",
    "homepage": "https://example.com/",
    "area": "austin-tx",
    "activity": "stand-up-comedy-show",
    "timezone": "America/Chicago"
  }
]
```

- `url`: the venue's `.ics` address (`webcal://` is fine). Many venue sites, Google Calendars ("Settings, Integrate calendar, public address in iCal format") and Meetup/Eventbrite organizer pages offer one. I did not ship any real feed addresses: finding and checking them is yours to do, and an unverified URL would be a guess.
- `homepage`: used as the event's link when an event has no URL of its own.
- `area`: an area key from `npm run places -- status`. `activity`: an id from `ACTIVITY_CATALOG.md` (the lowercase-dashed name, e.g. `bar-trivia-night`). The area must already be seeded and have that activity.
- `timezone`: IANA zone, used for times the feed doesn't give a zone for.

Run `npm run events -- import` to import now and see results, `npm run events -- feeds` for status. The server also imports each feed every 12 hours (not more often; failures retry after 15 minutes) unless `PLACES_SCHEDULER=off`. Each import replaces what that feed supplied before with its current upcoming events (next 60 days). If a download fails, the old events stay.

What the reader understands (`server/events/ical.ts`): UTC, floating and TZID times (daylight-saving aware), folded lines, cancelled events, and repeating events that are DAILY, WEEKLY (with BYDAY), or MONTHLY on the same day, with INTERVAL, COUNT, UNTIL, EXDATE and edited single occurrences. **Not handled:** all-day events are skipped, and other repeat rules (like "second Tuesday") produce only their first occurrence rather than a guess. Feeds are capped at 5 MB, are fetched over http(s) only, and only from the addresses in your config file.

### Adding events by hand

```bash
npm run events -- add --area austin-tx --activity bar-trivia-night --title "Trivia at Pint House" \
  --starts "2027-01-20 19:30" --tz America/Chicago --url https://example.com/trivia --venue "Pint House"
npm run events -- list --manual
npm run events -- remove 12
```

`--starts` takes either an exact time with an offset (`2027-01-20T19:30:00-06:00`) or a local time plus `--tz`. A link is required. Only hand-added events can be removed with `remove`; feed events are managed by their feed. This is a command rather than a web page on purpose: the app has no admin accounts yet, and an admin page without them would let anyone add events.

### How events are shown

Upcoming only, soonest first, up to 10 per activity. Each shows its date, venue, and links out to its source page. `events.source` records where it came from: `manual`, `feed:<id>` or `ticketmaster`. `event_attendance(event_id, user_id, status)` is reserved for Stage 4 RSVPs; the attendee count is a `COUNT` over it, so there's no counter to drift. Past events are deleted whenever any source refreshes.

### Ticketmaster (optional)

Set `TICKETMASTER_API_KEY` to also pull ticketed events for five activities (games, comedy, theater, classical/jazz, live music): 5 requests per area at most once a day, capped at `EVENTS_DAILY_REQUEST_CAP` (default 1,000). It does nothing and logs nothing without a key. Ticketmaster events show "via Ticketmaster". Its category names are untested against the live API, and its terms on storing events should be read before relying on it.

## Social (Stage 4)

**Public ratings.** A review (stars and/or "would try again") on a completed activity is visible to other signed-in users by default. The checkbox in the rating prompt, or the one on the activity page, makes it private; it can be flipped back at any time. Private reviews still shape that user's own recommendations. A single SQL condition (`VISIBLE` in `server/social.ts`) decides what counts as visible, and both the community aggregate and the list of reviews use it, so they can't disagree. `tests/social.test.ts` checks that a private review is missing from both.

**What other users can see about a person:** display name and profile picture, and nothing else (no email, location, preferences or history). `PublicUser` in `shared/constants.ts` is the only shape returned for another user. Profile pictures live at unguessable `/uploads/avatars/...` addresses (as since Stage 1), which are only ever handed out on a public review or attendee list.

**Community rating.** On the activity page: "Ruckreation users: 4.3★ (12 ratings)" next to "Google: 4.6★ (N reviews at the top places)", with a note that they are different things. It is the mean of other users' public star ratings for that activity in that area (your own rating is excluded and shown separately), plus the share who would try it again.

**Event attendance.** `PUT/DELETE /api/events/:id/attendance`. Public by default and not behind a toggle, as the brief asked. The event page (`/events/:id`) lists up to 100 attendees (you first) and the full count. Past events can't be joined but can always be left.

**Discover bar.** A card shows "N people planning to attend" when one of its activity's upcoming events has attendees; with several, the one with the most people. Nothing is rendered for zero.

**Comments and the Social tab.** A review can carry a short comment (up to 500 characters, in the rating prompt). It follows the stars' rules exactly: shown only when the activity is completed and the review is public, on the activity page and in the **Social** tab. The Social tab (`GET /api/social?scope=all|city&before=<cursor>`) is a scrolling feed of public reviews, newest first, 20 a page, each with the person's name and picture, the activity, its **city**, the stars, "would try again" and the comment. "Everywhere" or "<your city> only" filters it. Your own posts appear in it, marked "(you)". A review with nothing in it (no stars, answer or comment) is not shown. Paging uses a (time, user, activity) cursor so new posts can't cause repeats or gaps. Suspended people vanish from it. Each post has a Report button.

**Cities on the Activities tab.** Every activity belongs to a city (its area). The tab now shows one city at a time: your current city by default, with a chip row to switch to any other city you've saved or completed something in (chips appear once there are two or more). Nothing from another city is mixed into the lists or the Saved/Completed counts. "Current" follows your location, so after you move, the new city leads and the old one stays one tap away.

### Decisions the brief didn't cover

- **Existing reviews appear in the Social tab.** Reviews are public by default, so every public review made before this feature now shows up in the feed, with any comment. Nobody could have written a comment before. If that is a problem, make existing reviews private first.
- **Existing reviews became public.** Anything rated during Stage 3 testing defaults to public, because "public by default" applies to all reviews. There is no real user data yet; if there were, I'd have asked first.
- **Ratings are per activity in an area, not per catalog template.** "Sunset kayak paddle" in Austin and in Denver are separate activities with separate community ratings, since they rest on different businesses.
- **No minimum count.** One public rating is shown as "(1 rating)". With a small user base that makes a single person's rating identifiable by name; a threshold (say, 3 before showing an average) is a one-line change if you'd rather.
- **Any signed-in user can open any activity's page**, not only ones in their area. Activity data isn't private.
- **Attendance is "going" only.** The schema also allows "interested"; nothing uses it.
- **The Discover card links to the activity page** ("Details and ratings"), and the attendance bar links to the event, so people can reach both without a new discovery surface.
- **The bar counts everyone**, including you.

### Nearly free, not built (say the word)

- Per-person profile pages: needs a page per user and a decision about what's on it.
- Likes or replies on Social posts, and following people: the feed is read-only today.
- A minimum number of ratings before the community average appears (see above).
- An "interested" state (the column exists).
- Letting attendance be hidden per event: one more column and checkbox.

## Password reset, account deletion and attempt limits

**Email.** Reset links go out by SMTP. Set `SMTP_URL` (an `smtp://` or `smtps://` URL from any provider: SES, Postmark, Mailgun, a Gmail app password), `MAIL_FROM` and `APP_URL`. Without `SMTP_URL`, development prints the email (with the link) to the server console, so you can try the flow locally; production sends nothing and logs an error, while the page still answers normally. No email service is chosen for you, and none is required for anything except resets.

**Without email.** The app runs fine with no SMTP: sign-ups are marked verified straight away and "Forgot password?" sends nothing. When someone is locked out, reset their password as the operator: `npm run accounts -- reset-password them@example.com` prints a new random password (shown once, never stored), signs them out everywhere, and you pass it on privately. On Fly: `fly ssh console --app <app> -C "npm run accounts -- reset-password them@example.com"`. There is no change-password screen yet, so they keep that password. If you never turn email on, the Privacy page has no email-provider line; add it back (in `LegalPages.tsx`) when you do.

**Reset flow.** "Forgot password?" on the login page, then an email with a link to `/reset-password?token=...`. Design points:
- The answer never reveals whether an email has an account (same response, nothing sent for unknown addresses).
- The link comes from `APP_URL`, not the request, so a forged Host header can't point it elsewhere.
- Only a SHA-256 of the token is stored. Links last 1 hour, work once, and a newer link cancels older ones. At most 3 per account per hour.
- A successful reset signs the account out on every device and mails a "your password was changed" notice.
- The page removes the token from the address bar immediately, and the server sends `Referrer-Policy: no-referrer`.

**Deleting an account.** Profile tab, "Delete my account", confirm with the password. Everything cascades from the user row: profile, preferences, saved/completed activities and ratings, event attendance, sessions, reset links, and the profile picture file. Other people's data is untouched; this person's public ratings and "going" disappear from community averages and attendee lists (tested). There is no grace period or undo. The only things not deleted are anonymous: the shared business data and events, which belong to no one.

**Attempt limits.** Per client address, in memory (reset by a restart, not shared between servers): 20 sign-ins per 15 minutes, 20 sign-ups, 5 reset requests, 10 reset submissions and 10 deletion attempts per hour. Over the limit gets a 429 with `Retry-After`. Behind a proxy the app trusts one hop (`trust proxy`), so make sure your proxy sets the forwarded address, or everyone looks like one client. `AUTH_RATE_LIMIT=off` disables them (tests).

**Not built:** changing your password while signed in, changing your email, and data export.

## Activity photos

Each of the 44 activities has one stock photo, chosen by hand to show the *kind* of activity (restaurants and drinks use pictures of the food or drink, e.g. "weekend brunch food"). They live in `client/public/activity-photos/<template id>.jpg` (960 px wide, about 7 MB in all) and are served as ordinary static files, so there is no photo API, no per-photo cost and nothing from Google.

- **Source and licenses:** Wikimedia Commons, only public-domain, CC0 and CC BY photos (never ShareAlike, NonCommercial or NoDerivatives). `client/src/photoCredits.json` records the title, author, license and source link of each, and the **Photo credits** page (`/photo-credits`, linked from the sign-up Terms line and the Profile footer) shows them. `tests/photos.test.ts` fails if a photo is missing, uncredited, or under another license.
- **Swapping one:** put a new JPEG at the same path and update that activity's entry in `photoCredits.json`. Adding an activity to the catalog needs its photo and credit too, or the test fails.
- **Limits:** these are amateur photos, not studio stock, and a few are loose fits (the escape room is an antique padlock). Some show people, who have no connection to this app. Commons licenses cover copyright but not a person's likeness, so prefer photos where nobody is clearly identifiable. This isn't legal advice: read Commons' reuse guidance before you launch.

## Invite-only sign-up

Sign-up is closed by default: nobody can create an account without a code from you. Logging in is unchanged, and existing accounts are untouched.

```bash
npm run invites -- create "Sam"                # one code, works once
npm run invites -- create "Book club" --uses 8 --days 14
npm run invites -- list                        # who has been invited, used or not
npm run invites -- revoke 3                    # stop a code from working
```

- A code looks like `K7QMX-4TPA2` (no look-alike characters; case, spaces and dashes don't matter). With `APP_URL` set, `create` also prints a link, `/signup?invite=CODE`, that fills the code in and removes it from the address bar.
- Only a hash is stored, so a code is shown **once**, when you create it. Lost one? Revoke it and make another.
- Codes work once by default, can expire, and can be revoked. Revoking doesn't remove accounts already made with it; use `npm run moderation -- suspend <user>` for that. Each account records which invite it came from.
- The code is checked before anything else, so someone without one learns nothing (not even whether an email is registered). Failed guesses count against the sign-up attempt limit.
- **Your own account:** create an invite first, then sign up with it.
- To open sign-up to everyone later, set `INVITE_ONLY=off`.

This narrows who can use the app. It does not change what Google's terms require of you (see "Google's terms"), and the Privacy and Terms pages still apply to your invitees.

## Email verification

On when the server has both a mailer (`SMTP_URL`, or the dev console mailer) and `APP_URL`; otherwise accounts are verified at sign-up. New accounts get a link (24 hours, one use, hash stored, 5 per hour). Until it's clicked the app shows a "check your email" screen with a resend button, and the API returns 403 `{code:"email_unverified"}` for everything except `/api/auth/*`, health, categories and cities. Accounts that existed before this feature were backfilled as verified. A successful password reset also verifies the email, since it proves the inbox.

## Reports and moderation

Public content is only a display name, a picture, and public reviews (stars, answer and comment), so moderation is deliberately small.
- **Users:** a "Report" link beside each public review and each event attendee. Reasons: inappropriate name, inappropriate picture, spam, harassment, other (note up to 500 chars). Duplicate open reports collapse into one; 20 per day per reporter.
- **You:** `npm run moderation` with `reports [--all]`, `remove-picture <userId>`, `rename <userId> <name>`, `hide-review <userId> <activityId>`, `remove-comment <userId> <activityId>` (deletes a comment, keeps the stars), `suspend <userId>`, `unsuspend <userId>`, `resolve <reportId> [note]`, `flagged-places` (businesses users marked "doesn't match this activity", with a Google Maps link to check each) and `restore-place <activity-slug> <google-place-id>` (undo it).
- **Wrong businesses.** Google's search always returns something, so each result must also look like its activity (its Google type or name fits; see `server/places/relevance.ts`) and have enough reviews and a decent rating. An activity with nothing that fits is left out of that area instead of being filled with the nearest bar. Users can also tap the three dots next to a business on an activity's page and choose "This doesn't match the activity"; reports are kept per activity and Google place id, so they survive refreshes.
- A suspended user is signed out everywhere, can't sign in, and disappears from attendee lists, counts and community ratings. Nothing is deleted, so it's reversible.
- Nobody reviews the queue unless you do. Check it on a schedule.

## Legal pages

`/terms` and `/privacy` are linked from sign-up and the Profile tab. They describe what the app actually does (what's collected, retention, deletion, Google as a data source), but they are **drafts, not legal advice**. While `LEGAL_DRAFT = true` in `client/src/legal.ts` they show a banner. Replace `OPERATOR_NAME`, `CONTACT_EMAIL` and `GOVERNING_LAW`, confirm `MINIMUM_AGE` and `BACKUP_RETENTION_DAYS`, get them reviewed, then flip the flag.

## Deployment and backups

See `docs/DEPLOY.md` for the settings table, first deploy, restore, and a launch checklist. In short: one instance (SQLite), a persistent volume at `/data`, HTTPS in front. `npm run backup` writes a consistent snapshot (`VACUUM INTO`) plus the avatars into `BACKUP_DIR`, keeping the newest `BACKUP_KEEP` (default 14). Run it from cron and copy the result off the machine.
