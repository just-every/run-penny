ALTER TABLE boards ADD COLUMN moderation_mode TEXT NOT NULL DEFAULT 'hold'
  CHECK (moderation_mode IN ('hold','auto_publish','require_screening'));

ALTER TABLE requests ADD COLUMN hold_reason TEXT;
ALTER TABLE requests ADD COLUMN not_screened INTEGER NOT NULL DEFAULT 0 CHECK (not_screened IN (0,1));

ALTER TABLE request_comments ADD COLUMN hold_reason TEXT;
ALTER TABLE request_comments ADD COLUMN not_screened INTEGER NOT NULL DEFAULT 0 CHECK (not_screened IN (0,1));

ALTER TABLE request_content_submissions ADD COLUMN hold_reason TEXT;
ALTER TABLE request_content_submissions ADD COLUMN not_screened INTEGER NOT NULL DEFAULT 0 CHECK (not_screened IN (0,1));
ALTER TABLE request_content_submissions ADD COLUMN previous_title TEXT;
ALTER TABLE request_content_submissions ADD COLUMN previous_description TEXT;

ALTER TABLE request_comment_edits ADD COLUMN hold_reason TEXT;
ALTER TABLE request_comment_edits ADD COLUMN not_screened INTEGER NOT NULL DEFAULT 0 CHECK (not_screened IN (0,1));
ALTER TABLE request_comment_edits ADD COLUMN previous_body TEXT;
