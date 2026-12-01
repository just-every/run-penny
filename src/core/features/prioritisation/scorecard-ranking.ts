import { MutationError } from '@/core/app/operator-mutations'
import { listSegmentStatement, type StoredSegment, decodeSegment } from '../segments/repository'
import { requestAccountDemandSql } from './rows'
import { weightedScore, type ScorecardEntity } from './scorecard-model'
import { decodeRatings, decodeVersion } from './scorecard-repository'

interface ScorerRow { id: string; idea_id: string; version_id: string; operator_id: string; scorer: string; ratings_json: string }
export type ScorecardRanking = Awaited<ReturnType<typeof readScorecard>>
export type RankedIdea = ScorecardRanking['rows'][number]

export async function readScorecard(db: D1Database, id: string, segmentId: string | null, actor: string) {
 const [cards, versions, ideas, scores, segments] = await db.batch([
  db.prepare('SELECT entity FROM penny_scorecards WHERE id=?').bind(id),
  db.prepare('SELECT id,scorecard_id,revision,name,criteria_json FROM penny_scorecard_versions WHERE scorecard_id=? ORDER BY revision DESC').bind(id),
  db.prepare(`WITH ${requestAccountDemandSql}, target_card AS (SELECT entity FROM penny_scorecards WHERE id=?),
   segment_demand AS (
    SELECT DISTINCT d.request_id FROM account_demand d JOIN accounts a ON a.id=d.account_id
    JOIN penny_segments s ON s.internal_owner_id=a.internal_owner_id WHERE s.id=?2
   )
   SELECT r.id,r.title FROM requests r,target_card c
   WHERE c.entity='requests' AND r.withdrawn_at IS NULL AND r.merged_into_request_id IS NULL
    AND (?2 IS NULL OR EXISTS(SELECT 1 FROM segment_demand d WHERE d.request_id=r.id))
   UNION ALL
   SELECT f.id,f.name AS title FROM penny_features f,target_card c
   WHERE c.entity='features' AND (?2 IS NULL OR EXISTS(
    SELECT 1 FROM penny_feature_requests l JOIN segment_demand d ON d.request_id=l.request_id
    JOIN requests r ON r.id=l.request_id WHERE l.feature_id=f.id AND r.withdrawn_at IS NULL AND r.merged_into_request_id IS NULL))
   ORDER BY title,id`).bind(id, segmentId),
  db.prepare(`SELECT s.id,coalesce(s.request_id,s.feature_id) AS idea_id,s.version_id,s.operator_id,o.display_name AS scorer,s.ratings_json
   FROM penny_scorecard_scores s JOIN penny_scorecard_versions v ON v.id=s.version_id JOIN operators o ON o.id=s.operator_id
   WHERE v.scorecard_id=? ORDER BY o.display_name,s.operator_id`).bind(id),
  listSegmentStatement(db),
 ])
 const card = cards.results[0] as { entity: ScorecardEntity } | undefined
 if (!card) throw new MutationError(404, 'Scorecard not found.')
 const availableSegments = (segments.results as unknown as StoredSegment[]).map(decodeSegment)
 if (segmentId && !availableSegments.some(segment => segment.id === segmentId)) throw new MutationError(404, 'Segment not found.')

 const history = (versions.results as unknown as Parameters<typeof decodeVersion>[0][]).map(decodeVersion)
 const current = history[0]
 const byVersion = new Map(history.map(version => [version.id, version]))
 const byIdea = new Map<string, { id: string; versionId: string; scorer: string; yours: boolean; ratings: number[]; weighted: number }[]>()
 for (const record of scores.results as unknown as ScorerRow[]) {
  const ratings = decodeRatings(record.ratings_json)
  const ballots = byIdea.get(record.idea_id) ?? []
  ballots.push({
   id: record.id, versionId: record.version_id, scorer: record.scorer, yours: record.operator_id === actor,
   ratings, weighted: weightedScore(byVersion.get(record.version_id)!.criteria, ratings),
  })
  byIdea.set(record.idea_id, ballots)
 }
 const rows = (ideas.results as { id: string; title: string }[]).map(idea => {
  const ballots = byIdea.get(idea.id) ?? []
  const latest = ballots.filter(ballot => ballot.versionId === current.id)
  const weighted = latest.length ? latest.reduce((sum, ballot) => sum + ballot.weighted, 0) / latest.length : null
  return { ...idea, ballots, weighted }
 })
 // The native title and ID order breaks ties, including rows with no scores.
 rows.sort((a, b) => (b.weighted ?? -1) - (a.weighted ?? -1))
 return { id, entity: card.entity, current, history: history.slice(1), segments: availableSegments.map(({id, name}) => ({id, name})), rows }
}
