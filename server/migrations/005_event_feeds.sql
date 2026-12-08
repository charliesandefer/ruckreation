-- Bookkeeping for calendar-feed imports (one row per configured feed).
CREATE TABLE event_feed_runs (
  feed_id    TEXT PRIMARY KEY,
  attempt_at TEXT NOT NULL,
  fetched_at TEXT,              -- last successful import
  event_count INTEGER NOT NULL DEFAULT 0,
  error      TEXT
);
