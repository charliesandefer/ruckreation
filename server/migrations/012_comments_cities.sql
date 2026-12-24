-- Short optional comment on a completed activity, shown with the review when the review is public.
-- Same visibility rules as the stars: only when completed and not private (see server/social.ts).
ALTER TABLE user_activity_responses ADD COLUMN comment TEXT CHECK (comment IS NULL OR length(comment) BETWEEN 1 AND 500);
-- The social feed pages through public reviews newest-first.
CREATE INDEX user_activity_responses_feed ON user_activity_responses(completed, review_public, reviewed_at);
