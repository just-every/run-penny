CREATE TABLE penny_roadmap_themes (
 roadmap_item_id TEXT PRIMARY KEY NOT NULL REFERENCES roadmap_items(id) ON DELETE CASCADE,
 name TEXT NOT NULL CHECK(length(trim(name)) BETWEEN 1 AND 160)
);
CREATE INDEX penny_roadmap_themes_name ON penny_roadmap_themes(name);

-- Earlier saved views called linked tags themes. Keep the exact tag filter.
UPDATE penny_roadmap_views
SET definition_json = json_remove(json_set(definition_json, '$.linkedTag', json_extract(definition_json, '$.theme')), '$.theme')
WHERE json_type(definition_json, '$.theme') = 'text';
