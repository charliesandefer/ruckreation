-- When an area's events were last fetched (events refresh daily, separately from Places data).
ALTER TABLE areas ADD COLUMN events_refreshed_at TEXT;
ALTER TABLE areas ADD COLUMN events_attempt_at TEXT;
