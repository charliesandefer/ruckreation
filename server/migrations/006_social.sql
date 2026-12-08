-- Stage 4: a review is public by default; its owner can hide it per activity.
-- Only the star rating and "would try again" answer are ever shown, with the user's display
-- name and picture. A private review still feeds that user's own recommendations.
ALTER TABLE user_activity_responses ADD COLUMN review_public INTEGER NOT NULL DEFAULT 1 CHECK (review_public IN (0, 1));
CREATE INDEX user_activity_responses_public ON user_activity_responses(activity_id, review_public, completed);
