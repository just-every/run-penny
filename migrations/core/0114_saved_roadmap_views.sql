CREATE TABLE penny_roadmap_views (
 id TEXT PRIMARY KEY NOT NULL,
 name TEXT NOT NULL CHECK(length(trim(name)) BETWEEN 1 AND 160),
 definition_json TEXT NOT NULL CHECK(json_valid(definition_json) AND json_type(definition_json)='object'),
 created_at TEXT NOT NULL,
 UNIQUE(name,definition_json)
);
