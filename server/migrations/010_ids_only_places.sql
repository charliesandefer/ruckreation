-- Google Places compliance: keep only what Google lets us store ------------------
-- Place IDs may be kept indefinitely and coordinates for up to 30 days (we refresh and
-- purge inside that window). Names, addresses, ratings, review counts, price levels,
-- photos, websites and the review-count history behind "trending" are NOT stored any
-- more: they are fetched live when a card is shown (PlacesService.details in server/places/service.ts).
-- Dropping a column rewrites its table, so the old values are gone from the live rows.
DROP TABLE place_snapshots;

ALTER TABLE places DROP COLUMN name;
ALTER TABLE places DROP COLUMN address;
ALTER TABLE places DROP COLUMN rating;
ALTER TABLE places DROP COLUMN review_count;
ALTER TABLE places DROP COLUMN price_level;
ALTER TABLE places DROP COLUMN photo_name;
ALTER TABLE places DROP COLUMN website_url;
ALTER TABLE places DROP COLUMN types;

ALTER TABLE activities DROP COLUMN adjusted_rating;
ALTER TABLE activities DROP COLUMN review_total;
ALTER TABLE activities DROP COLUMN trending;
ALTER TABLE activities DROP COLUMN trend_ratio;

ALTER TABLE activity_places DROP COLUMN adjusted_rating;
