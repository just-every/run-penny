-- Erasure now removes a person's details from the agent door's records and a
-- restore keeps those records, so their presence no longer refuses either one.
-- Triggers only: no table, column or row changes.
DROP TRIGGER IF EXISTS penny_agent_erasure_fence;
DROP TRIGGER IF EXISTS penny_agent_identity_erasure_fence;
DROP TRIGGER IF EXISTS penny_agent_restore_custody;
DROP TRIGGER IF EXISTS penny_agent_release_bootstrap_binding;
-- A restore replaces the product actor of a signed-in operator. The actor that
-- arrives with the same sign-in is bound again by penny_agent_bind_product_actor.
CREATE TRIGGER penny_agent_release_bootstrap_binding BEFORE DELETE ON operators
 BEGIN DELETE FROM penny_agent_people WHERE actor_id=OLD.id; END;
