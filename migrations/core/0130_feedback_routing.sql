-- Workspace rules and the board context presented at initial evidence capture.
CREATE TABLE penny_feedback_rules (
 position INTEGER PRIMARY KEY CONSTRAINT penny_feedback_rule_targets CHECK (position > 0),
 source_type TEXT,
 board_id TEXT REFERENCES boards(id) ON DELETE CASCADE,
 keyword TEXT,
 owner_id TEXT REFERENCES operators(id) ON DELETE CASCADE,
 tag_id TEXT REFERENCES tags(id) ON DELETE CASCADE,
 CHECK (source_type IS NOT NULL OR board_id IS NOT NULL OR keyword IS NOT NULL),
 CHECK ((owner_id IS NULL) <> (tag_id IS NULL))
);
CREATE TABLE penny_feedback_capture_boards (
 evidence_id TEXT PRIMARY KEY NOT NULL REFERENCES evidence_items(id) ON DELETE CASCADE,
 board_id TEXT NOT NULL REFERENCES boards(id) ON DELETE CASCADE
);

CREATE TRIGGER data_guard_feedback_rules_insert BEFORE INSERT ON penny_feedback_rules WHEN NOT EXISTS(SELECT 1 FROM data_state s WHERE s.singleton=1 AND (s.phase='idle' OR (s.phase='applying' AND EXISTS(SELECT 1 FROM data_apply_claims c WHERE c.operation_id=s.lock_id)))) BEGIN SELECT RAISE(ABORT,'data_maintenance'); END;
CREATE TRIGGER data_guard_feedback_rules_update BEFORE UPDATE ON penny_feedback_rules WHEN NOT EXISTS(SELECT 1 FROM data_state s WHERE s.singleton=1 AND (s.phase='idle' OR (s.phase='applying' AND EXISTS(SELECT 1 FROM data_apply_claims c WHERE c.operation_id=s.lock_id)))) BEGIN SELECT RAISE(ABORT,'data_maintenance'); END;
CREATE TRIGGER data_guard_feedback_rules_delete BEFORE DELETE ON penny_feedback_rules WHEN NOT EXISTS(SELECT 1 FROM data_state s WHERE s.singleton=1 AND (s.phase='idle' OR (s.phase='applying' AND EXISTS(SELECT 1 FROM data_apply_claims c WHERE c.operation_id=s.lock_id)))) BEGIN SELECT RAISE(ABORT,'data_maintenance'); END;
CREATE TRIGGER feedback_native_feedback_rules_insert AFTER INSERT ON penny_feedback_rules BEGIN UPDATE feedback_import_native_revision SET revision=revision+1 WHERE singleton=1; END;
CREATE TRIGGER feedback_native_feedback_rules_update AFTER UPDATE ON penny_feedback_rules BEGIN UPDATE feedback_import_native_revision SET revision=revision+1 WHERE singleton=1; END;
CREATE TRIGGER feedback_native_feedback_rules_delete AFTER DELETE ON penny_feedback_rules BEGIN UPDATE feedback_import_native_revision SET revision=revision+1 WHERE singleton=1; END;

CREATE TRIGGER data_guard_capture_boards_insert BEFORE INSERT ON penny_feedback_capture_boards WHEN NOT EXISTS(SELECT 1 FROM data_state s WHERE s.singleton=1 AND (s.phase='idle' OR (s.phase='applying' AND EXISTS(SELECT 1 FROM data_apply_claims c WHERE c.operation_id=s.lock_id)))) BEGIN SELECT RAISE(ABORT,'data_maintenance'); END;
CREATE TRIGGER data_guard_capture_boards_update BEFORE UPDATE ON penny_feedback_capture_boards WHEN NOT EXISTS(SELECT 1 FROM data_state s WHERE s.singleton=1 AND (s.phase='idle' OR (s.phase='applying' AND EXISTS(SELECT 1 FROM data_apply_claims c WHERE c.operation_id=s.lock_id)))) BEGIN SELECT RAISE(ABORT,'data_maintenance'); END;
CREATE TRIGGER data_guard_capture_boards_delete BEFORE DELETE ON penny_feedback_capture_boards WHEN NOT EXISTS(SELECT 1 FROM data_state s WHERE s.singleton=1 AND (s.phase='idle' OR (s.phase='applying' AND EXISTS(SELECT 1 FROM data_apply_claims c WHERE c.operation_id=s.lock_id)))) BEGIN SELECT RAISE(ABORT,'data_maintenance'); END;
CREATE TRIGGER feedback_native_capture_boards_insert AFTER INSERT ON penny_feedback_capture_boards BEGIN UPDATE feedback_import_native_revision SET revision=revision+1 WHERE singleton=1; END;
CREATE TRIGGER feedback_native_capture_boards_update AFTER UPDATE ON penny_feedback_capture_boards BEGIN UPDATE feedback_import_native_revision SET revision=revision+1 WHERE singleton=1; END;
CREATE TRIGGER feedback_native_capture_boards_delete AFTER DELETE ON penny_feedback_capture_boards BEGIN UPDATE feedback_import_native_revision SET revision=revision+1 WHERE singleton=1; END;
