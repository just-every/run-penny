import { roadmapTags } from '../workspace/tag-relations'
import type { Choice } from '@/core/app/ui/loop-form'
import type { RoadmapDefinition, RoadmapFacet } from './view-query'

// Segment demand follows the live native account-owner rule. Accounts can be
// linked to the item or its bet, and to requests mapped or linked by feature.
const segmentDemand = `
 WITH linked_requests(id) AS (
  SELECT request_id FROM roadmap_request_mappings WHERE roadmap_item_id=x.id AND withdrawn_at IS NULL
  UNION
  SELECT r.request_id FROM penny_feature_roadmap f JOIN penny_feature_requests r ON r.feature_id=f.feature_id
  WHERE f.roadmap_item_id=x.id
 ), current_requests AS (
  SELECT r.id,r.author_requester_id FROM requests r JOIN linked_requests l ON l.id=r.id
  WHERE r.withdrawn_at IS NULL AND r.merged_into_request_id IS NULL
 ), people(id) AS (
  SELECT author_requester_id FROM current_requests
  UNION SELECT v.requester_id FROM request_votes v JOIN current_requests r ON r.id=v.request_id
 ), evidence(id) AS (
  SELECT evidence_id FROM roadmap_evidence_links WHERE roadmap_item_id=x.id
  UNION SELECT evidence_id FROM candidate_bet_evidence_links WHERE candidate_bet_id=x.candidate_bet_id
  UNION SELECT l.evidence_id FROM request_evidence_links l JOIN current_requests r ON r.id=l.request_id
 ), demand(account_id) AS (
  SELECT account_id FROM candidate_bet_account_links WHERE candidate_bet_id=x.candidate_bet_id
  UNION SELECT e.account_id FROM evidence_items e JOIN evidence l ON l.id=e.id
  UNION SELECT l.account_id FROM requester_account_links l JOIN people p ON p.id=l.requester_id
        JOIN requesters r ON r.id=p.id WHERE r.blocked_at IS NULL
 )
 SELECT 1 FROM demand d JOIN accounts a ON a.id=d.account_id
 JOIN penny_segments s ON s.internal_owner_id=a.internal_owner_id WHERE s.id=?
`

export function roadmapPredicate(filters: RoadmapDefinition) {
 const hierarchy = `SELECT 1 FROM penny_feature_roadmap l
  JOIN penny_features f ON f.id=l.feature_id JOIN penny_components c ON c.id=f.component_id
  WHERE l.roadmap_item_id=x.id`
 const terms = [
  [filters.product, `EXISTS(${hierarchy} AND c.product_id=?)`],
  [filters.component, `EXISTS(${hierarchy} AND c.id=?)`],
  [filters.owner, "EXISTS(SELECT 1 FROM operators p WHERE p.id=x.owner_operator_id AND p.id=? AND p.email NOT LIKE '%@erased.invalid')"],
  [filters.theme, 'EXISTS(SELECT 1 FROM penny_roadmap_themes t WHERE t.roadmap_item_id=x.id AND t.name=?)'],
  [filters.linkedTag, `? IN (${roadmapTags('x.id')})`],
  [filters.segment, `EXISTS(${segmentDemand})`],
 ] as const
 const clauses = terms.flatMap(([value, sql]) => value ? [{ sql, value }] : [])
 return clauses.length ? { sql: clauses.map(clause => clause.sql).join(' AND '), values: clauses.map(clause => clause.value) } : undefined
}

export async function roadmapFacetChoices(db: D1Database): Promise<Record<RoadmapFacet, Choice[]>> {
 const choices = await db.batch<Choice>([
  db.prepare('SELECT id,name AS label FROM penny_products ORDER BY name,id'),
  db.prepare(`SELECT c.id,p.name || ' / ' || c.name AS label FROM penny_components c
    JOIN penny_products p ON p.id=c.product_id ORDER BY p.name,c.name,c.id`),
  db.prepare("SELECT id,display_name AS label FROM operators WHERE email NOT LIKE '%@erased.invalid' ORDER BY display_name,id"),
  db.prepare('SELECT DISTINCT name AS id,name AS label FROM penny_roadmap_themes ORDER BY name COLLATE NOCASE,name'),
  db.prepare('SELECT id,name AS label FROM penny_segments ORDER BY name,id'),
  db.prepare('SELECT id,name AS label FROM tags ORDER BY name,id'),
 ])
 const [product, component, owner, theme, segment, linkedTag] = choices.map(result => result.results)
 return { product, component, owner, theme, segment, linkedTag }
}
