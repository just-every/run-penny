const agentRefusal = (scope: string) => `CASE WHEN policy.local_paused=1 OR json_extract(policy.envelope,'$.paused')=1 THEN 'agents_paused'
 WHEN person.status IS NOT 'active' OR agent.revoked IS NOT 0 OR decision.id IS NULL
  OR json_extract(decision.row,'$.tombstone') IS NOT NULL THEN 'agent_authority_revoked'
 WHEN EXISTS(SELECT 1 FROM json_each(policy.envelope,'$.revoked.consents')
  WHERE value=json_extract(decision.row,'$.consent')) THEN 'agent_consent_revoked'
 WHEN EXISTS(SELECT 1 FROM json_each(policy.envelope,'$.revoked.agents')
  WHERE value=activity.agent_id) THEN 'agent_authority_revoked'
 WHEN policy.id IS NULL OR (json_extract(decision.row,'$.consent') IS NOT NULL AND
  (policy.envelope IS NULL OR json_extract(policy.envelope,'$.exp')<=unixepoch()
   OR json_extract(policy.envelope,'$.revision') IS NOT json_extract(decision.row,'$.revision')
   OR NOT EXISTS(SELECT 1 FROM bs_settings WHERE singleton=1 AND stopped=0)))
  THEN 'agent_policy_unavailable'
 WHEN json_extract(decision.row,'$.client_id') LIKE 'penny-api/%' AND NOT EXISTS(
  SELECT 1 FROM integration_tokens t JOIN penny_api_issuers issuer ON issuer.token_id=t.id
  WHERE 'penny-api/'||t.id=json_extract(decision.row,'$.client_id') AND t.namespace='penny-api'
   AND issuer.native_operator_id=person.id AND issuer.operator_version=person.version AND t.revoked_at IS NULL
   AND (t.expires_at IS NULL OR t.expires_at>unixepoch('subsec')*1000)
   AND EXISTS(SELECT 1 FROM json_each(t.scopes) WHERE value=${scope}))
  THEN 'agent_authority_revoked'
 END`
const agentAuthority = `LEFT JOIN agent_door_audit decision ON decision.id=activity.door_operation_id
 LEFT JOIN oa_operators person ON person.id=activity.sponsor_native_id
 LEFT JOIN agent_door_agents agent ON agent.id=activity.agent_id AND agent.sponsor=person.id
 LEFT JOIN agent_door_state policy ON policy.id=1`
// The status action key is its door operation. The first publication notice
// shares the request and transaction timestamp of its moderation audit entry.
// A merge notice belongs to the merge recorded on the duplicate.
// A digest has one outbound effect. Check every contributing agent at final
// admission and use the most recent attribution for its sender.
export const agentDeliverySql = `SELECT activity.prepared_by AS sender,
 ${agentRefusal("CASE e.kind WHEN 'merge' THEN 'merges:write' ELSE 'status:write' END")} AS refusal
 FROM notification_intents i JOIN notification_events e ON e.id=i.event_id
 LEFT JOIN request_status_updates s ON s.id=e.subject_id AND s.request_id=e.request_id
 LEFT JOIN request_merges merged ON e.kind='merge' AND merged.id=e.subject_id
 JOIN audit_entries activity ON activity.entity_type='request' AND activity.entity_id=COALESCE(merged.source_request_id,e.request_id)
  AND activity.occurred_at=COALESCE(merged.merged_at,e.created_at) AND activity.agent_id IS NOT NULL
  AND ((activity.action='request.status_changed' AND activity.door_operation_id=s.action_key)
   OR (activity.action='request.moderated' AND e.id='publication:'||e.request_id)
   OR (activity.action='request.merged' AND merged.id IS NOT NULL))
 ${agentAuthority}
 WHERE i.batch_id=? AND e.kind IN('status','merge') ORDER BY e.created_at DESC,e.id DESC`
/** The same rule for a private message to one author. Aliases: outbox row n, moderation event e, question note.
 * The message shares the request and timestamp of the audit entry its agent left. */
const authorActivity = (select: string) => `(SELECT ${select} FROM audit_entries activity ${agentAuthority}
 WHERE activity.entity_type='request' AND activity.agent_id IS NOT NULL
  AND ((n.event_type='moderation_rejected' AND activity.action='request.moderated' AND activity.entity_id=e.subject_id AND activity.occurred_at=e.created_at)
   OR (n.event_type='reporter_question' AND activity.action='request.question_asked' AND activity.entity_id=note.request_id AND activity.occurred_at=note.created_at))
 LIMIT 1)`
export const authorAgentSender = authorActivity('activity.prepared_by')
export const authorAgentRefusal = authorActivity(agentRefusal("CASE n.event_type WHEN 'moderation_rejected' THEN 'moderation:write' ELSE 'questions:write' END"))
