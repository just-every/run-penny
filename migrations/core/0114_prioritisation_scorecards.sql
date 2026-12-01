CREATE TABLE penny_scorecards (
 id TEXT PRIMARY KEY NOT NULL,
 entity TEXT NOT NULL CHECK(entity IN ('requests','features'))
);

CREATE TABLE penny_scorecard_versions (
 id TEXT PRIMARY KEY NOT NULL,
 scorecard_id TEXT NOT NULL REFERENCES penny_scorecards(id),
 revision INTEGER NOT NULL CHECK(revision >= 1),
 name TEXT NOT NULL CHECK(length(trim(name)) > 0),
 criteria_json TEXT NOT NULL CHECK(json_valid(criteria_json)),
 created_at TEXT NOT NULL,
 UNIQUE(scorecard_id, revision)
);

CREATE TABLE penny_scorecard_scores (
 id TEXT PRIMARY KEY NOT NULL,
 version_id TEXT NOT NULL REFERENCES penny_scorecard_versions(id),
 request_id TEXT REFERENCES requests(id),
 feature_id TEXT REFERENCES penny_features(id),
 operator_id TEXT NOT NULL REFERENCES operators(id),
 ratings_json TEXT NOT NULL CHECK(json_valid(ratings_json)),
 updated_at TEXT NOT NULL,
 CHECK((request_id IS NULL) != (feature_id IS NULL))
);
CREATE UNIQUE INDEX penny_scorecard_request_scores ON penny_scorecard_scores(version_id, request_id, operator_id) WHERE request_id IS NOT NULL;
CREATE UNIQUE INDEX penny_scorecard_feature_scores ON penny_scorecard_scores(version_id, feature_id, operator_id) WHERE feature_id IS NOT NULL;
CREATE INDEX penny_scorecard_scores_request ON penny_scorecard_scores(request_id);
CREATE INDEX penny_scorecard_scores_feature ON penny_scorecard_scores(feature_id);
