-- "This business doesn't match this activity": a user marks a business as wrong for an activity
-- (a mislabelled Google listing, or a poor match in a small town). It disappears for that user
-- straight away, and for everyone once enough different people agree (PLACE_MISMATCH_HIDE_AFTER).
-- Keyed by activity *template* and Google place id (not row ids), so a report survives the
-- twice-monthly refresh that rebuilds each area's activities and place rows.
CREATE TABLE place_mismatch_reports (
  user_id         INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  template_id     TEXT NOT NULL REFERENCES activity_templates(id) ON UPDATE CASCADE ON DELETE CASCADE,
  google_place_id TEXT NOT NULL,
  created_at      TEXT NOT NULL,
  PRIMARY KEY (user_id, template_id, google_place_id)
);
CREATE INDEX place_mismatch_by_place ON place_mismatch_reports(template_id, google_place_id);
