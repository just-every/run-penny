CREATE TABLE penny_evidence_suggestion_dismissals (
  evidence_id TEXT NOT NULL REFERENCES evidence_items(id) ON DELETE CASCADE,
  request_id TEXT NOT NULL REFERENCES requests(id) ON DELETE CASCADE,
  created_at TEXT NOT NULL,
  PRIMARY KEY (evidence_id, request_id)
);
CREATE INDEX penny_evidence_suggestion_dismissals_request ON penny_evidence_suggestion_dismissals(request_id);

CREATE TRIGGER data_guard_penny_evidence_suggestion_dismissals_insert BEFORE INSERT ON penny_evidence_suggestion_dismissals
WHEN NOT EXISTS(SELECT 1 FROM data_state s WHERE s.singleton=1 AND (s.phase='idle' OR (s.phase='applying' AND EXISTS(SELECT 1 FROM data_apply_claims c WHERE c.operation_id=s.lock_id))))
BEGIN SELECT RAISE(ABORT,'data_maintenance'); END;
CREATE TRIGGER data_guard_penny_evidence_suggestion_dismissals_delete BEFORE DELETE ON penny_evidence_suggestion_dismissals
WHEN NOT EXISTS(SELECT 1 FROM data_state s WHERE s.singleton=1 AND (s.phase='idle' OR (s.phase='applying' AND EXISTS(SELECT 1 FROM data_apply_claims c WHERE c.operation_id=s.lock_id))))
BEGIN SELECT RAISE(ABORT,'data_maintenance'); END;

CREATE TRIGGER feedback_native_penny_evidence_suggestion_dismissals_insert AFTER INSERT ON penny_evidence_suggestion_dismissals
BEGIN UPDATE feedback_import_native_revision SET revision=revision+1 WHERE singleton=1; END;
CREATE TRIGGER feedback_native_penny_evidence_suggestion_dismissals_delete AFTER DELETE ON penny_evidence_suggestion_dismissals
BEGIN UPDATE feedback_import_native_revision SET revision=revision+1 WHERE singleton=1; END;
