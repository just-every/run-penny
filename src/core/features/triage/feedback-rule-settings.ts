import { audit } from '../decisions/write-support'
import { NativeError } from '../auth/native-tokens'
import { ownershipCatalog } from '../ownership/repository'
import { availableRoutingTargets, routingMatches } from './feedback-routing'
import { feedbackPreviewLimit, type FeedbackRule, type FeedbackRulePreview, type FeedbackRuleSettings } from './feedback-rule-input'

const ruleColumns = 'position,source_type,board_id,keyword,owner_id,tag_id'
const incomingRules = `rules AS (
 SELECT CAST(key AS INTEGER)+1 AS position, json_extract(value,'$.sourceType') AS source_type,
  json_extract(value,'$.boardId') AS board_id, json_extract(value,'$.keyword') AS keyword,
  CASE WHEN json_extract(value,'$.action.kind')='owner' THEN json_extract(value,'$.action.targetId') END AS owner_id,
  CASE WHEN json_extract(value,'$.action.kind')='tag' THEN json_extract(value,'$.action.targetId') END AS tag_id
 FROM json_each(?)
)`

function unavailableTarget() {
 return new NativeError('feedback_rule_target_unavailable',422,'A rule uses an unavailable board, operator or tag. Choose a current option and try again.')
}

export async function feedbackRuleSettings(db: D1Database): Promise<FeedbackRuleSettings> {
 type RuleRow = { sourceType: FeedbackRule['sourceType']; boardId: string | null; keyword: string | null; ownerId: string | null; tagId: string | null }
 const [catalog, stored, tags] = await Promise.all([
  ownershipCatalog(db),
  db.prepare(`SELECT source_type AS sourceType,board_id AS boardId,keyword,owner_id AS ownerId,tag_id AS tagId
    FROM penny_feedback_rules ORDER BY position`).all<RuleRow>(),
  db.prepare('SELECT id,name FROM tags ORDER BY name,id').all<{ id: string; name: string }>(),
 ])
 return {
  canConfigure: true,
  rules: stored.results.map(({ sourceType, boardId, keyword, ownerId, tagId }) => ({
   sourceType, boardId, keyword, action: ownerId ? { kind:'owner', targetId:ownerId } : { kind:'tag', targetId:tagId! },
  })),
  boards: catalog.boards.map(({ id, name }) => ({ id, name })),
  operators: catalog.operators,
  tags: tags.results,
 }
}

export async function previewFeedbackRules(db: D1Database, rules: FeedbackRule[]): Promise<FeedbackRulePreview> {
 const value = JSON.stringify(rules)
 const [invalid, results] = await db.batch([
  db.prepare(`WITH ${incomingRules} SELECT 1 FROM rules rule WHERE NOT (${availableRoutingTargets}) LIMIT 1`).bind(value),
  db.prepare(`WITH ${incomingRules}, recent AS (
   SELECT id,source_type,created_at FROM evidence_items WHERE review_state='unreviewed' AND withdrawn_at IS NULL
   ORDER BY created_at DESC,id DESC LIMIT ${feedbackPreviewLimit}
  ), items AS (
   SELECT r.*,COALESCE(c.board_id,p.board_id) AS board_id,v.wording
   FROM recent r JOIN evidence_versions v ON v.evidence_id=r.id AND v.version_number=1
   LEFT JOIN penny_feedback_capture_boards c ON c.evidence_id=r.id
   LEFT JOIN requests p ON p.id=(SELECT k.request_id FROM request_submission_keys k
    WHERE k.evidence_id=r.id AND r.source_type='portal_request' AND c.evidence_id IS NULL LIMIT 1)
  ),${routingMatches}
  SELECT (SELECT count(*) FROM recent) AS scanned,COALESCE((
   SELECT json_group_array(json_object('evidenceId',id,'sourceType',source_type,'boardName',board_name,
    'excerpt',substr(wording,1,160),'position',position))
   FROM (SELECT matched.*,b.name AS board_name FROM matched JOIN recent USING(id)
    LEFT JOIN boards b ON b.id=matched.board_id ORDER BY recent.created_at DESC,matched.id DESC,position LIMIT 50)
  ),'[]') AS matches`).bind(value),
 ])
 if (invalid.results.length) throw unavailableTarget()
 const row = results.results[0] as { scanned: number; matches: string }
 return { scanned:row.scanned, matches:JSON.parse(row.matches) }
}

export async function saveFeedbackRules(db: D1Database, rules: FeedbackRule[], actor: string) {
 const now = new Date().toISOString()
 try {
  await db.batch([
   db.prepare('DELETE FROM penny_feedback_rules'),
   db.prepare(`WITH ${incomingRules}
    INSERT INTO penny_feedback_rules(${ruleColumns})
    SELECT CASE WHEN ${availableRoutingTargets} THEN position ELSE 0 END,source_type,board_id,keyword,owner_id,tag_id
    FROM rules rule`).bind(JSON.stringify(rules)),
   audit(db,actor,'workspace','1','triage.rules_saved',now,{ count:rules.length }),
  ])
 } catch (error) {
  if (String(error).includes('penny_feedback_rule_targets')) throw unavailableTarget()
  throw error
 }
}
