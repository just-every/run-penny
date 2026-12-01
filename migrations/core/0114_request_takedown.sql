-- Reuse Penny's publication gate while retaining the original publication time.
ALTER TABLE requests ADD COLUMN removed_publication_at TEXT;
ALTER TABLE requests ADD COLUMN removal_reason TEXT;
ALTER TABLE requests ADD COLUMN permanently_deleted_at TEXT;
