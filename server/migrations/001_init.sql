-- Accounts --------------------------------------------------------------
CREATE TABLE users (
  id            INTEGER PRIMARY KEY,
  email         TEXT NOT NULL UNIQUE COLLATE NOCASE,
  password_hash TEXT NOT NULL,
  created_at    TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at    TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

-- Server-side sessions. `id` is the SHA-256 of the cookie token, so a copy of
-- the database does not hand out live sessions.
CREATE TABLE sessions (
  id         TEXT PRIMARY KEY,
  user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  expires_at TEXT NOT NULL
);
CREATE INDEX sessions_user_id ON sessions(user_id);

-- Profile (1:1 with users) ----------------------------------------------
CREATE TABLE profiles (
  user_id                 INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  display_name            TEXT NOT NULL,
  avatar_path             TEXT,
  -- 'device' = live browser coordinates, 'city' = typed US city. NULL until onboarding sets it.
  location_mode           TEXT CHECK (location_mode IN ('device', 'city')),
  -- The origin for distance math, whichever mode is active
  -- (for 'city' these are the city's coordinates).
  latitude                REAL CHECK (latitude BETWEEN -90 AND 90),
  longitude               REAL CHECK (longitude BETWEEN -180 AND 180),
  city_name               TEXT,
  city_state              TEXT,
  location_updated_at     TEXT,
  has_children            INTEGER CHECK (has_children IN (0, 1)),
  activity_level          TEXT CHECK (activity_level IN ('sedentary', 'light', 'moderate', 'very_active')),
  budget_level            INTEGER CHECK (budget_level BETWEEN 1 AND 4),
  onboarding_completed_at TEXT,
  created_at              TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at              TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  CHECK (location_mode IS NULL OR (latitude IS NOT NULL AND longitude IS NOT NULL)),
  CHECK (location_mode IS NOT 'city' OR (city_name IS NOT NULL AND city_state IS NOT NULL))
);

-- One row per age range a user has kids in.
CREATE TABLE profile_child_age_ranges (
  user_id   INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  age_range TEXT NOT NULL CHECK (age_range IN ('0-1', '2-4', '5-8', '9-12', '13-17')),
  PRIMARY KEY (user_id, age_range)
);

-- Categories & preferences ----------------------------------------------
-- A real table (not an enum or array column) so later stages can add categories
-- and point businesses/activities at them by foreign key.
CREATE TABLE categories (
  slug       TEXT PRIMARY KEY,
  name       TEXT NOT NULL,
  sort_order INTEGER NOT NULL,
  active     INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0, 1))
);

CREATE TABLE user_category_preferences (
  user_id       INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  category_slug TEXT NOT NULL REFERENCES categories(slug) ON UPDATE CASCADE,
  rating        INTEGER NOT NULL CHECK (rating BETWEEN 0 AND 4),
  updated_at    TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  PRIMARY KEY (user_id, category_slug)
);
