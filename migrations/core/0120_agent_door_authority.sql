-- Agent door upgrade to the rer 0.2.282 runtime: Base's 0049 (withdrawn access), 0051 (review versions), 0052 (the
-- Business authorization saved with a waiting call) and 0053 (the owner's lasting answers), in that order. A question
-- a Business agent left waiting before this update holds no saved authorization, so it closes and is asked again.
CREATE TABLE IF NOT EXISTS agent_door_access_revocations (
  issuer TEXT NOT NULL,
  origin TEXT NOT NULL,
  business TEXT NOT NULL,
  installation_id TEXT NOT NULL,
  token_id TEXT NOT NULL,
  token_exp INTEGER NOT NULL,
  PRIMARY KEY (issuer, origin, business, installation_id, token_id)
);
CREATE INDEX IF NOT EXISTS agent_door_access_revocations_expiry ON agent_door_access_revocations(token_exp);
-- Existing marks are the baseline. No rewrite of saved decisions, markers or relay entries.
ALTER TABLE agent_door_reviews ADD COLUMN version INTEGER NOT NULL DEFAULT 0
  CHECK(typeof(version)='integer' AND version BETWEEN 0 AND 9007199254740991);
-- Only rows with a retained binding need to be scanned on delivery.
CREATE INDEX IF NOT EXISTS agent_door_approval_token
  ON agent_door_approvals(json_extract(saved,'$.businessAuthority.tokenId'))
  WHERE json_extract(saved,'$.businessAuthority') IS NOT NULL;

-- An adopted withdrawal and its effect on existing holds commit together.
-- Executing is owned by the original runner. Never declare its effect absent.
CREATE TRIGGER IF NOT EXISTS agent_door_approval_withdrawn AFTER UPDATE OF saved ON agent_door_approvals
WHEN NEW.state='pending' AND json_extract(NEW.saved,'$.withdrawn') IS NOT NULL
BEGIN
  UPDATE agent_door_approvals SET state='refused',version=version+1,
    result=json_set(json_extract(saved,'$.result'),'$.outcome','refused','$.code',json_extract(saved,'$.withdrawn'))
    WHERE id=NEW.id;
  UPDATE agent_door_calls SET state='refused',outcome=(SELECT result FROM agent_door_approvals WHERE id=NEW.id),
    expires_at=coalesce(expires_at,unixepoch()*1000+2592000000)
    WHERE agent=json_extract(NEW.saved,'$.principal.agent.id')
      AND key=coalesce(json_extract(NEW.saved,'$.claimKey'),json_extract(NEW.saved,'$.key'))
      AND decision_id=json_extract(NEW.saved,'$.decision_id');
END;

CREATE TRIGGER IF NOT EXISTS agent_door_approval_retired AFTER INSERT ON agent_door_access_revocations
BEGIN
  UPDATE agent_door_approvals SET saved=json_set(saved,'$.withdrawn','approval_authority_lost')
    WHERE (state IN ('pending','executing') OR (state='executed' AND json_extract(saved,'$.key') IS NULL))
      AND json_extract(saved,'$.withdrawn') IS NULL
      AND json_extract(saved,'$.nativeCommitted') IS NULL
      AND json_extract(saved,'$.businessAuthority') IS NOT NULL
      AND json_extract(saved,'$.businessAuthority.issuer')=NEW.issuer
      AND json_extract(saved,'$.businessAuthority.origin')=NEW.origin
      AND json_extract(saved,'$.businessAuthority.installation')=NEW.installation_id
      AND json_extract(saved,'$.businessAuthority.business')=NEW.business
      AND json_extract(saved,'$.businessAuthority.tokenId')=NEW.token_id
      AND json_extract(saved,'$.businessAuthority.exp')=NEW.token_exp;
END;

CREATE TRIGGER IF NOT EXISTS agent_door_approval_policy AFTER UPDATE OF envelope,local_paused ON agent_door_state
BEGIN
  UPDATE agent_door_approvals SET saved=json_set(saved,'$.withdrawn','approval_authority_lost')
    WHERE (state IN ('pending','executing') OR (state='executed' AND json_extract(saved,'$.key') IS NULL))
      AND json_extract(saved,'$.withdrawn') IS NULL
      AND json_extract(saved,'$.nativeCommitted') IS NULL AND json_extract(saved,'$.businessAuthority') IS NOT NULL
      AND (NEW.local_paused<>0 OR json_extract(NEW.envelope,'$.paused') IS NOT 0
        OR json_extract(NEW.envelope,'$.business') IS NOT json_extract(saved,'$.businessAuthority.business')
        OR json_extract(NEW.envelope,'$.iss') IS NOT json_extract(saved,'$.businessAuthority.issuer')
        OR json_extract(NEW.envelope,'$.aud') IS NOT json_extract(saved,'$.businessAuthority.origin')
        OR json_extract(NEW.envelope,'$.sub') IS NOT json_extract(saved,'$.businessAuthority.installation')
        OR json_extract(saved,'$.principal.agent.id') IN (SELECT value FROM json_each(NEW.envelope,'$.revoked.agents'))
        OR json_extract(saved,'$.principal.consent') IN (SELECT value FROM json_each(NEW.envelope,'$.revoked.consents')));
END;

-- Completed reads can still perform a fresh read until their deadline.
-- Other terminal rows never need the original binding again.
CREATE TRIGGER IF NOT EXISTS agent_door_approval_forget AFTER UPDATE OF state ON agent_door_approvals
WHEN NEW.state IN ('rejected','expired','refused','uncertain','executed')
  AND (NEW.state<>'executed' OR json_extract(NEW.saved,'$.key') IS NOT NULL)
  AND json_extract(NEW.saved,'$.businessAuthority') IS NOT NULL
BEGIN
  UPDATE agent_door_approvals SET saved=json_remove(saved,'$.businessAuthority') WHERE id=NEW.id;
END;

-- Drain old Workers first. Pre-source MCP holds with consent were Business calls.
UPDATE agent_door_approvals SET saved=json_set(saved,'$.withdrawn','approval_unbound')
  WHERE state='pending' AND result IS NULL AND json_extract(saved,'$.tombstone') IS NULL
    AND json_extract(saved,'$.businessAuthority') IS NULL
    AND (json_extract(saved,'$.principal.source')='business' OR
      (json_extract(saved,'$.principal.source') IS NULL AND json_extract(saved,'$.door')='mcp'
        AND json_extract(saved,'$.principal.consent') IS NOT NULL));

-- A drained execution without a result may already have changed native data.
UPDATE agent_door_approvals SET state='uncertain'
  WHERE state='executing' AND result IS NULL AND json_extract(saved,'$.tombstone') IS NULL
    AND json_extract(saved,'$.businessAuthority') IS NULL
    AND (json_extract(saved,'$.principal.source')='business' OR
      (json_extract(saved,'$.principal.source') IS NULL AND json_extract(saved,'$.door')='mcp'
        AND json_extract(saved,'$.principal.consent') IS NOT NULL));
-- Install after saved-authority.sql and Business settings. Adapters with
-- another Stop store must invalidate these holds in their own Stop write.
CREATE TRIGGER IF NOT EXISTS agent_door_approval_stop AFTER UPDATE OF stopped ON bs_settings
WHEN NEW.singleton=1 AND NEW.stopped=1
BEGIN
  UPDATE agent_door_approvals SET saved=json_set(saved,'$.withdrawn','sponsor_unavailable')
    WHERE (state IN ('pending','executing') OR (state='executed' AND json_extract(saved,'$.key') IS NULL))
      AND json_extract(saved,'$.withdrawn') IS NULL
      AND json_extract(saved,'$.nativeCommitted') IS NULL AND json_extract(saved,'$.businessAuthority') IS NOT NULL;
END;
-- The owner's lasting yes to one kind of customer send. Only adds: one table, one index, one trigger. Safe to run
-- again and to renumber. A row changes once, when it is taken back.
CREATE TABLE IF NOT EXISTS agent_door_standing_approvals (
  id TEXT PRIMARY KEY NOT NULL,
  business TEXT NOT NULL,
  installation TEXT NOT NULL,
  owner TEXT NOT NULL,
  native_owner TEXT NOT NULL,
  surface TEXT NOT NULL,
  rule TEXT NOT NULL,
  classes TEXT NOT NULL CHECK(json_valid(classes)),
  granted_at TEXT NOT NULL,
  granted_by_approval TEXT NOT NULL,
  revoked_at TEXT,
  revoked_by TEXT
) WITHOUT ROWID;
CREATE UNIQUE INDEX IF NOT EXISTS agent_door_standing_active
  ON agent_door_standing_approvals(business, installation, surface) WHERE revoked_at IS NULL;
CREATE TRIGGER IF NOT EXISTS agent_door_standing_revoke_only
  BEFORE UPDATE ON agent_door_standing_approvals
  WHEN OLD.revoked_at IS NOT NULL OR NEW.revoked_at IS NULL OR NEW.revoked_by IS NULL
    OR NEW.id IS NOT OLD.id OR NEW.business IS NOT OLD.business OR NEW.installation IS NOT OLD.installation
    OR NEW.owner IS NOT OLD.owner OR NEW.native_owner IS NOT OLD.native_owner OR NEW.surface IS NOT OLD.surface
    OR NEW.rule IS NOT OLD.rule OR NEW.classes IS NOT OLD.classes OR NEW.granted_at IS NOT OLD.granted_at
    OR NEW.granted_by_approval IS NOT OLD.granted_by_approval
  BEGIN SELECT RAISE(ABORT,'standing_approval_immutable'); END;
