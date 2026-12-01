CREATE TABLE penny_portal_brand_assets (
 id TEXT PRIMARY KEY NOT NULL,
 kind TEXT NOT NULL CHECK(kind IN ('logo','favicon')),
 storage_key TEXT NOT NULL UNIQUE CHECK(storage_key='portal-brand/'||id),
 content_type TEXT NOT NULL,
 byte_size INTEGER NOT NULL CHECK(byte_size>0),
 sha256 TEXT NOT NULL,
 state TEXT NOT NULL CHECK(state IN ('writing','published','discarding'))
);

ALTER TABLE penny_portal_branding ADD COLUMN company_name TEXT;
ALTER TABLE penny_portal_branding ADD COLUMN website_url TEXT;
ALTER TABLE penny_portal_branding ADD COLUMN theme TEXT NOT NULL DEFAULT 'light' CHECK(theme IN ('light','dark','system'));
ALTER TABLE penny_portal_branding ADD COLUMN logo_id TEXT REFERENCES penny_portal_brand_assets(id);
ALTER TABLE penny_portal_branding ADD COLUMN favicon_id TEXT REFERENCES penny_portal_brand_assets(id);

CREATE TRIGGER data_guard_penny_portal_brand_assets_insert BEFORE INSERT ON penny_portal_brand_assets
 WHEN (SELECT phase FROM data_state WHERE singleton=1)<>'idle' AND NOT EXISTS(SELECT 1 FROM data_apply_claims c JOIN data_state s ON s.lock_id=c.operation_id WHERE s.phase='applying')
 BEGIN SELECT RAISE(ABORT,'data_maintenance'); END;
CREATE TRIGGER data_guard_penny_portal_brand_assets_update BEFORE UPDATE ON penny_portal_brand_assets
 WHEN NOT (OLD.state='writing' AND NEW.state='discarding') AND (SELECT phase FROM data_state WHERE singleton=1)<>'idle' AND NOT EXISTS(SELECT 1 FROM data_apply_claims c JOIN data_state s ON s.lock_id=c.operation_id WHERE s.phase='applying')
 BEGIN SELECT RAISE(ABORT,'data_maintenance'); END;
CREATE TRIGGER data_guard_penny_portal_brand_assets_delete BEFORE DELETE ON penny_portal_brand_assets
 WHEN OLD.state<>'discarding' AND (SELECT phase FROM data_state WHERE singleton=1)<>'idle' AND NOT EXISTS(SELECT 1 FROM data_apply_claims c JOIN data_state s ON s.lock_id=c.operation_id WHERE s.phase='applying')
 BEGIN SELECT RAISE(ABORT,'data_maintenance'); END;
