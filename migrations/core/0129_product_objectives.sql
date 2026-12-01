CREATE TABLE penny_objectives (
 id TEXT PRIMARY KEY,
 name TEXT NOT NULL CHECK(length(trim(name)) BETWEEN 1 AND 160),
 owner_id TEXT NOT NULL REFERENCES operators(id),
 starts_on TEXT NOT NULL CHECK(date(starts_on) IS starts_on),
 ends_on TEXT NOT NULL CHECK(date(ends_on) IS ends_on AND ends_on >= starts_on),
 key_results_json TEXT NOT NULL CHECK(json_valid(key_results_json) AND json_type(key_results_json)='array'),
 revision INTEGER NOT NULL DEFAULT 1 CHECK(revision > 0),
 created_at TEXT NOT NULL,
 updated_at TEXT NOT NULL
);

CREATE TABLE penny_objective_features (
 objective_id TEXT NOT NULL REFERENCES penny_objectives(id) ON DELETE CASCADE,
 feature_id TEXT NOT NULL REFERENCES penny_features(id) ON DELETE CASCADE,
 PRIMARY KEY(objective_id,feature_id)
);
CREATE INDEX penny_objective_features_feature ON penny_objective_features(feature_id);

CREATE TABLE penny_objective_decisions (
 objective_id TEXT NOT NULL REFERENCES penny_objectives(id) ON DELETE CASCADE,
 decision_id TEXT NOT NULL REFERENCES decisions(id) ON DELETE CASCADE,
 PRIMARY KEY(objective_id,decision_id)
);
CREATE INDEX penny_objective_decisions_decision ON penny_objective_decisions(decision_id);

CREATE TABLE penny_objective_roadmap_items (
 objective_id TEXT NOT NULL REFERENCES penny_objectives(id) ON DELETE CASCADE,
 roadmap_item_id TEXT NOT NULL REFERENCES roadmap_items(id) ON DELETE CASCADE,
 PRIMARY KEY(objective_id,roadmap_item_id)
);
CREATE INDEX penny_objective_roadmap_item ON penny_objective_roadmap_items(roadmap_item_id);

-- Internal delivery inherits feature and decision objectives. UNION deduplicates
-- an item explicitly linked to the same objective through another path.
CREATE VIEW penny_roadmap_objectives AS
 SELECT objective_id,roadmap_item_id FROM penny_objective_roadmap_items
 UNION
 SELECT o.objective_id,r.roadmap_item_id
 FROM penny_feature_roadmap r JOIN penny_objective_features o ON o.feature_id=r.feature_id
 UNION
 SELECT o.objective_id,r.id
 FROM roadmap_items r JOIN penny_objective_decisions o ON o.decision_id=r.decision_id;
