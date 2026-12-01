-- Corrections apply to one request's public history without modifying the sealed roadmap publication.
CREATE TABLE penny_published_roadmap_edits (
  id TEXT PRIMARY KEY NOT NULL,
  history_id TEXT NOT NULL REFERENCES roadmap_update_histories(id),
  editor_id TEXT NOT NULL REFERENCES operators(id),
  version_number INTEGER NOT NULL CHECK (version_number > 0),
  previous_body TEXT NOT NULL,
  body TEXT NOT NULL,
  created_at TEXT NOT NULL,
  UNIQUE (history_id, version_number)
);

CREATE TRIGGER data_guard_penny_published_roadmap_edits_insert BEFORE INSERT ON penny_published_roadmap_edits
 WHEN NOT EXISTS(SELECT 1 FROM data_state s WHERE s.singleton=1 AND (s.phase='idle' OR
   (s.phase='applying' AND EXISTS(SELECT 1 FROM data_apply_claims c WHERE c.operation_id=s.lock_id))))
 BEGIN SELECT RAISE(ABORT,'data_maintenance'); END;
CREATE TRIGGER data_guard_penny_published_roadmap_edits_update BEFORE UPDATE ON penny_published_roadmap_edits
 WHEN NOT EXISTS(SELECT 1 FROM data_state s WHERE s.singleton=1 AND s.phase='applying'
   AND EXISTS(SELECT 1 FROM data_apply_claims c WHERE c.operation_id=s.lock_id))
 BEGIN SELECT RAISE(ABORT,'data_maintenance'); END;
CREATE TRIGGER data_guard_penny_published_roadmap_edits_delete BEFORE DELETE ON penny_published_roadmap_edits
 WHEN NOT EXISTS(SELECT 1 FROM data_state s WHERE s.singleton=1 AND s.phase='applying'
   AND EXISTS(SELECT 1 FROM data_apply_claims c WHERE c.operation_id=s.lock_id))
 BEGIN SELECT RAISE(ABORT,'data_maintenance'); END;

CREATE TRIGGER penny_redaction_published_roadmap_edits_insert AFTER INSERT ON penny_published_roadmap_edits
 BEGIN UPDATE penny_redaction_content SET revision=revision+1 WHERE singleton=1; END;
CREATE TRIGGER penny_redaction_published_roadmap_edits_update AFTER UPDATE ON penny_published_roadmap_edits
 BEGIN UPDATE penny_redaction_content SET revision=revision+1 WHERE singleton=1; END;
CREATE TRIGGER penny_redaction_published_roadmap_edits_delete AFTER DELETE ON penny_published_roadmap_edits
 BEGIN UPDATE penny_redaction_content SET revision=revision+1 WHERE singleton=1; END;
