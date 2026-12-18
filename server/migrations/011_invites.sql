-- Invite-only sign-up ----------------------------------------------------------
-- Only the SHA-256 of a code is stored, so a copy of the database can't be used to sign up.
-- A code can be used `max_uses` times (default once), can expire, and can be revoked.
CREATE TABLE invites (
  id         INTEGER PRIMARY KEY,
  code_hash  TEXT NOT NULL UNIQUE,
  label      TEXT,                                   -- your note, e.g. who it's for
  max_uses   INTEGER NOT NULL DEFAULT 1 CHECK (max_uses > 0),
  uses       INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  expires_at TEXT,
  revoked_at TEXT
);

-- Which invite an account came from (kept if the invite is later deleted).
ALTER TABLE users ADD COLUMN invite_id INTEGER REFERENCES invites(id) ON DELETE SET NULL;
