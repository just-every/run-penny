-- Keep publication identity and effect payloads while correcting public wording.
ALTER TABLE request_status_updates ADD COLUMN corrected_body TEXT;
ALTER TABLE attachments ADD COLUMN publication_withdrawn_at TEXT;

CREATE TABLE penny_published_edits (
  id TEXT PRIMARY KEY NOT NULL,
  request_id TEXT REFERENCES requests(id),
  comment_id TEXT REFERENCES request_comments(id),
  status_update_id TEXT REFERENCES request_status_updates(id),
  attachment_id TEXT REFERENCES attachments(id),
  editor_id TEXT NOT NULL REFERENCES operators(id),
  previous_title TEXT,
  previous_body TEXT,
  previous_category TEXT,
  created_at TEXT NOT NULL,
  CHECK ((request_id IS NOT NULL) + (comment_id IS NOT NULL) +
    (status_update_id IS NOT NULL) + (attachment_id IS NOT NULL) = 1)
);

CREATE INDEX penny_published_edits_request ON penny_published_edits(request_id);
CREATE INDEX penny_published_edits_comment ON penny_published_edits(comment_id);
CREATE INDEX penny_published_edits_status ON penny_published_edits(status_update_id);
CREATE INDEX penny_published_edits_attachment ON penny_published_edits(attachment_id);

CREATE TRIGGER data_guard_penny_published_edits_insert BEFORE INSERT ON penny_published_edits
 WHEN (SELECT phase FROM data_state WHERE singleton=1)<>'idle'
 AND NOT EXISTS(SELECT 1 FROM data_apply_claims c JOIN data_state s ON s.lock_id=c.operation_id WHERE s.phase='applying')
 BEGIN SELECT RAISE(ABORT,'data_maintenance'); END;
CREATE TRIGGER data_guard_penny_published_edits_update BEFORE UPDATE ON penny_published_edits
 WHEN (SELECT phase FROM data_state WHERE singleton=1)<>'idle'
 AND NOT EXISTS(SELECT 1 FROM data_apply_claims c JOIN data_state s ON s.lock_id=c.operation_id WHERE s.phase='applying')
 BEGIN SELECT RAISE(ABORT,'data_maintenance'); END;
CREATE TRIGGER data_guard_penny_published_edits_delete BEFORE DELETE ON penny_published_edits
 WHEN (SELECT phase FROM data_state WHERE singleton=1)<>'idle'
 AND NOT EXISTS(SELECT 1 FROM data_apply_claims c JOIN data_state s ON s.lock_id=c.operation_id WHERE s.phase='applying')
 BEGIN SELECT RAISE(ABORT,'data_maintenance'); END;
