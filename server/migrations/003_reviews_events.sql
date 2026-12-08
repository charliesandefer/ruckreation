-- Stage 3: completion reviews, business links, events -------------------------------

-- A user's review of an activity they completed. Lives on the existing response row:
--   saved     = response 'liked' and completed = 0
--   completed = completed = 1 (from "mark complete" on Saved, or "already done" on Discover)
-- Both review fields are optional so "already done" can skip the prompt and be rated later.
-- (Only completed rows may have a review; the API enforces that.)
ALTER TABLE user_activity_responses ADD COLUMN completed_at TEXT;
ALTER TABLE user_activity_responses ADD COLUMN rating INTEGER CHECK (rating IS NULL OR rating BETWEEN 1 AND 5);
ALTER TABLE user_activity_responses ADD COLUMN would_repeat INTEGER CHECK (would_repeat IS NULL OR would_repeat IN (0, 1));
ALTER TABLE user_activity_responses ADD COLUMN reviewed_at TEXT;
UPDATE user_activity_responses SET completed_at = responded_at WHERE completed = 1;

CREATE INDEX user_activity_responses_user ON user_activity_responses(user_id, completed, responded_at);

-- Where "link out to the business" goes. Google's websiteUri is in the same billing tier as
-- the rating fields already requested, so it costs nothing extra. Filled in on the next refresh.
ALTER TABLE places ADD COLUMN website_url TEXT;

-- Events: a dated sub-record of an activity ----------------------------------------
-- No data source is connected yet (see README), so this is empty until one is chosen. A source
-- adapter writes rows with a (source, source_event_id) pair so re-syncs update, not duplicate.
CREATE TABLE events (
  id              INTEGER PRIMARY KEY,
  activity_id     INTEGER NOT NULL REFERENCES activities(id) ON DELETE CASCADE,
  place_id        INTEGER REFERENCES places(id) ON DELETE SET NULL,  -- the venue, when it is one of ours
  title           TEXT NOT NULL,
  starts_at       TEXT NOT NULL,                                     -- ISO 8601, UTC
  ends_at         TEXT,
  venue_name      TEXT,
  source          TEXT NOT NULL,                                     -- e.g. 'ticketmaster'
  source_event_id TEXT NOT NULL,
  source_url      TEXT NOT NULL,                                     -- link out to the listing
  created_at      TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at      TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  UNIQUE (source, source_event_id)
);
CREATE INDEX events_activity_start ON events(activity_id, starts_at);

-- Stage 4 groundwork: who is planning to attend an event. Nothing writes to this yet; the
-- API already reports a count from it. Keyed by (event, user), so "N people planning to
-- attend" is a COUNT with no schema change. Deleting an event or a user removes their rows.
CREATE TABLE event_attendance (
  event_id   INTEGER NOT NULL REFERENCES events(id) ON DELETE CASCADE,
  user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  status     TEXT NOT NULL DEFAULT 'going' CHECK (status IN ('going', 'interested')),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  PRIMARY KEY (event_id, user_id)
);
CREATE INDEX event_attendance_user ON event_attendance(user_id);
