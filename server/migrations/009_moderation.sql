-- Moderation: users can report what other users show publicly; the operator acts on reports
-- from the command line (npm run moderation). Suspended accounts are signed out, can't sign in,
-- and disappear from every public view.
ALTER TABLE users ADD COLUMN suspended_at TEXT;

CREATE TABLE reports (
  id             INTEGER PRIMARY KEY,
  reporter_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  target_user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  activity_id    INTEGER REFERENCES activities(id) ON DELETE CASCADE,   -- set when the report is about a review
  reason         TEXT NOT NULL CHECK (reason IN ('inappropriate-name', 'inappropriate-picture', 'spam', 'harassment', 'other')),
  note           TEXT,
  status         TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'resolved')),
  created_at     TEXT NOT NULL,
  resolved_at    TEXT,
  resolution     TEXT
);
CREATE INDEX reports_status ON reports(status, created_at);
CREATE INDEX reports_target ON reports(target_user_id);
