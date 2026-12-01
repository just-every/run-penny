-- Keep the existing roadmap and its settings. Named roadmaps carry their own
-- source, item selections and audience within the same installation.
CREATE TABLE penny_named_roadmaps (
 slug TEXT PRIMARY KEY NOT NULL,
 name TEXT NOT NULL CHECK(length(trim(name)) BETWEEN 1 AND 120),
 source TEXT NOT NULL CHECK(source IN ('approved_items','request_statuses')),
 board_slugs_json TEXT NOT NULL CHECK(json_valid(board_slugs_json) AND json_type(board_slugs_json)='array'),
 columns_json TEXT NOT NULL CHECK(json_valid(columns_json) AND json_type(columns_json)='array' AND json_array_length(columns_json)=4),
 shipped_days INTEGER CHECK(shipped_days IS NULL OR shipped_days IN (30,90,365)),
 audience TEXT NOT NULL CHECK(audience IN ('public','segment')),
 segment_id TEXT REFERENCES penny_segments(id) ON DELETE SET NULL,
 created_at TEXT NOT NULL,
 updated_at TEXT NOT NULL,
 CHECK(audience='segment' OR segment_id IS NULL)
);
CREATE INDEX penny_named_roadmaps_segment ON penny_named_roadmaps(segment_id);

-- Retain removed placements so an item does not return to the default public
-- roadmap when an owner removes it from a named roadmap.
CREATE TABLE penny_named_roadmap_items (
 roadmap_slug TEXT NOT NULL REFERENCES penny_named_roadmaps(slug) ON DELETE CASCADE,
 roadmap_item_id TEXT NOT NULL REFERENCES roadmap_items(id) ON DELETE CASCADE,
 listed INTEGER NOT NULL CHECK(listed IN (0,1)),
 PRIMARY KEY(roadmap_slug,roadmap_item_id)
);
CREATE INDEX penny_named_roadmap_items_item ON penny_named_roadmap_items(roadmap_item_id);
