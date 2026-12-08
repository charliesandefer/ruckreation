-- Activity templates (from ACTIVITY_CATALOG.md) ----------------------------
-- `id` is a slug of the activity name and is the stable key that user behavior
-- (likes, passes, later ratings) hangs off. Never reuse or rename one.
CREATE TABLE activity_templates (
  id          TEXT PRIMARY KEY,
  name        TEXT NOT NULL,
  cost_level  INTEGER NOT NULL CHECK (cost_level BETWEEN 1 AND 4),
  search_term TEXT NOT NULL,
  blurb       TEXT,
  sort_order  INTEGER NOT NULL,
  active      INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0, 1))
);

CREATE TABLE activity_template_categories (
  template_id   TEXT NOT NULL REFERENCES activity_templates(id) ON UPDATE CASCADE ON DELETE CASCADE,
  category_slug TEXT NOT NULL REFERENCES categories(slug) ON UPDATE CASCADE,
  PRIMARY KEY (template_id, category_slug)
);

-- Areas: the unit Places data is cached and refreshed by ------------------
-- A user's location snaps to the nearest major city (see server/places/areas.ts),
-- so a metro area costs one set of API calls however many users are in it.
CREATE TABLE areas (
  id                INTEGER PRIMARY KEY,
  key               TEXT NOT NULL UNIQUE,            -- e.g. 'austin-tx'
  name              TEXT NOT NULL,
  state             TEXT NOT NULL,
  latitude          REAL NOT NULL,
  longitude         REAL NOT NULL,
  search_radius_m   INTEGER NOT NULL,
  refresh_status    TEXT NOT NULL DEFAULT 'pending'
                    CHECK (refresh_status IN ('pending', 'refreshing', 'ready', 'failed')),
  last_attempt_at   TEXT,
  last_refreshed_at TEXT,
  last_active_at    TEXT,                            -- last time a user's feed used this area
  last_error        TEXT,
  created_at        TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

-- Businesses from Google Places, one row per Google place id -----------------
CREATE TABLE places (
  id              INTEGER PRIMARY KEY,
  google_place_id TEXT NOT NULL UNIQUE,
  name            TEXT NOT NULL,
  address         TEXT,
  latitude        REAL NOT NULL,
  longitude       REAL NOT NULL,
  rating          REAL,
  review_count    INTEGER NOT NULL DEFAULT 0,
  price_level     INTEGER CHECK (price_level BETWEEN 0 AND 4),  -- Google's scale; 0 = free; NULL = unknown
  photo_name      TEXT,                                          -- Google photo resource name; never sent to clients
  types           TEXT,                                          -- JSON array
  updated_at      TEXT NOT NULL
);

-- One row per place per refresh: the history trending is computed from.
CREATE TABLE place_snapshots (
  place_id     INTEGER NOT NULL REFERENCES places(id) ON DELETE CASCADE,
  taken_at     TEXT NOT NULL,
  rating       REAL,
  review_count INTEGER NOT NULL,
  PRIMARY KEY (place_id, taken_at)
);

-- An activity = a template resolved in an area. This is what the feed ranks.
CREATE TABLE activities (
  id              INTEGER PRIMARY KEY,
  area_id         INTEGER NOT NULL REFERENCES areas(id) ON DELETE CASCADE,
  template_id     TEXT NOT NULL REFERENCES activity_templates(id) ON UPDATE CASCADE,
  adjusted_rating REAL NOT NULL,
  review_total    INTEGER NOT NULL,
  place_count     INTEGER NOT NULL,
  trending        INTEGER NOT NULL DEFAULT 0 CHECK (trending IN (0, 1)),
  trend_ratio     REAL,
  active          INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0, 1)),
  computed_at     TEXT NOT NULL,
  UNIQUE (area_id, template_id)
);

-- The best few places behind an activity (Bayesian-adjusted rating, best first).
CREATE TABLE activity_places (
  activity_id     INTEGER NOT NULL REFERENCES activities(id) ON DELETE CASCADE,
  place_id        INTEGER NOT NULL REFERENCES places(id) ON DELETE CASCADE,
  position        INTEGER NOT NULL,
  adjusted_rating REAL NOT NULL,
  PRIMARY KEY (activity_id, place_id)
);
CREATE INDEX activity_places_place ON activity_places(place_id);

-- What each user did with each activity -------------------------------------
-- 'liked' + completed = "already done this". Stage 3 adds star ratings in its own
-- table and feeds them to the ranker as `rating` signals (see server/ranking.ts).
CREATE TABLE user_activity_responses (
  user_id      INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  activity_id  INTEGER NOT NULL REFERENCES activities(id) ON DELETE CASCADE,
  template_id  TEXT NOT NULL REFERENCES activity_templates(id) ON UPDATE CASCADE,
  response     TEXT NOT NULL CHECK (response IN ('liked', 'passed')),
  completed    INTEGER NOT NULL DEFAULT 0 CHECK (completed IN (0, 1)),
  responded_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  PRIMARY KEY (user_id, activity_id),
  CHECK (completed = 0 OR response = 'liked')
);
CREATE INDEX user_activity_responses_template ON user_activity_responses(user_id, template_id);

-- Google API request counters, to enforce monthly caps ------------------------
-- `period` is '2026-12' for monthly counters and '2026-12-08' for daily ones.
CREATE TABLE places_api_usage (
  period TEXT NOT NULL,
  kind   TEXT NOT NULL,
  count  INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (period, kind)
);
