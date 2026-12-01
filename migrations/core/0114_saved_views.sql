CREATE TABLE penny_saved_views (
 id TEXT PRIMARY KEY NOT NULL,
 entity TEXT NOT NULL CHECK(entity IN ('evidence','requests')),
 name TEXT NOT NULL CHECK(length(trim(name)) BETWEEN 1 AND 120),
 visibility TEXT NOT NULL CHECK(visibility IN ('private','shared')),
 filters_json TEXT NOT NULL CHECK(json_valid(filters_json) AND json_type(filters_json)='object'),
 created_by_operator_id TEXT NOT NULL REFERENCES operators(id),
 created_at TEXT NOT NULL
);
CREATE INDEX penny_saved_views_entity ON penny_saved_views(entity,visibility,created_by_operator_id);
CREATE INDEX penny_saved_views_creator ON penny_saved_views(created_by_operator_id);
