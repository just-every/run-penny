import { currentModerationRequest } from '../requests/moderation-claim'
import { publicRequestPredicate } from '../requests/publication-predicate'
import type { TimingWindow } from './input'

export type TimingMetric = { count: number; medianSeconds: number | null; p90Seconds: number | null }
export type TimingReport = {
  window: TimingWindow
  requests: number
  response: TimingMetric
  resolution: TimingMetric
}

// Keep event selection and ranking inside the guarded database read. Each
// request contributes at most one sample to each metric. Materialization also
// keeps SQLite from flattening the event sources past D1's compound SELECT limit.
// An approval can expose an already shipped item. Read its status at approval
// from transitions so reopening or replacing the mapping keeps that resolution.
const sql = `WITH cohort AS MATERIALIZED (
  SELECT r.id, unixepoch(r.created_at,'subsec') AS created, (${publicRequestPredicate}) AS is_public
  FROM requests r JOIN boards b ON b.id=r.board_id LEFT JOIN requesters author ON author.id=r.author_requester_id
  WHERE ${currentModerationRequest('r')}
    AND julianday(r.created_at)>=julianday(?) AND julianday(r.created_at)<julianday(?,'+1 day')
), direct_updates AS (
  SELECT c.id, u.public_status, u.published_at AS event_at, c.is_public
  FROM cohort c JOIN request_status_updates u ON u.request_id=c.id
), responses AS MATERIALIZED (
  SELECT c.id, m.published_at AS event_at
  FROM cohort c JOIN request_comments m ON m.request_id=c.id
  WHERE c.is_public AND m.moderation_state='approved' AND m.public_author_kind='operator'
  UNION ALL
  SELECT id, event_at FROM direct_updates WHERE is_public
  UNION ALL
  SELECT c.id, v.published_at
  FROM cohort c JOIN roadmap_update_histories h ON h.request_id=c.id JOIN roadmap_update_versions v ON v.id=h.version_id
  WHERE c.is_public AND v.published_at IS NOT NULL
), mapping_approvals AS MATERIALIZED (
  SELECT c.id, m.roadmap_item_id, m.approved_at
  FROM cohort c JOIN roadmap_request_mappings m ON m.request_id=c.id WHERE m.approved_at IS NOT NULL
  UNION ALL
  SELECT c.id, h.roadmap_item_id, h.approved_at
  FROM cohort c JOIN roadmap_mapping_history h ON h.request_id=c.id WHERE h.approved_at IS NOT NULL
), shipped_on_approval AS (
  SELECT a.id, a.approved_at AS event_at
  FROM mapping_approvals a JOIN roadmap_items i ON i.id=a.roadmap_item_id
  WHERE COALESCE(
    (SELECT t.to_status FROM roadmap_transitions t
     WHERE t.roadmap_item_id=i.id AND t.kind='status' AND julianday(t.created_at)<=julianday(a.approved_at)
     ORDER BY julianday(t.created_at) DESC,t.id DESC LIMIT 1),
    (SELECT COALESCE(t.from_status,'') FROM roadmap_transitions t
     WHERE t.roadmap_item_id=i.id AND t.kind='status' AND julianday(t.created_at)>julianday(a.approved_at)
     ORDER BY julianday(t.created_at),t.id LIMIT 1),
    i.status
  )='shipped'
), resolutions AS MATERIALIZED (
  SELECT id, event_at FROM direct_updates WHERE public_status IN ('shipped','declined')
  UNION ALL
  SELECT c.id, t.created_at
  FROM cohort c JOIN roadmap_update_targets a ON a.request_id=c.id
  JOIN roadmap_update_versions v ON v.id=a.version_id JOIN roadmap_transitions t ON t.id=v.transition_id
  WHERE t.to_status='shipped' AND t.from_status IS NOT 'shipped'
  UNION ALL
  SELECT id, event_at FROM shipped_on_approval
  UNION ALL
  SELECT c.id, s.changed_at
  FROM cohort c JOIN penny_request_status s ON s.request_id=c.id WHERE s.status IN ('shipped','declined')
), events AS (
  SELECT id, 'response' AS metric, event_at FROM responses
  UNION ALL SELECT id, 'resolution', event_at FROM resolutions
), elapsed AS (
  SELECT c.id, e.metric, MIN(ROUND((unixepoch(e.event_at,'subsec')-c.created)*1000)) AS milliseconds
  FROM cohort c JOIN events e ON e.id=c.id WHERE unixepoch(e.event_at,'subsec')>=c.created
  GROUP BY c.id,e.metric
), ranked AS (
  SELECT metric,milliseconds,ROW_NUMBER() OVER(PARTITION BY metric ORDER BY milliseconds) AS rank,
    COUNT(*) OVER(PARTITION BY metric) AS population
  FROM elapsed
), totals AS (
  SELECT metric,COUNT(*) AS count,
    AVG(milliseconds) FILTER (WHERE rank IN ((population+1)/2,(population+2)/2))/1000 AS medianSeconds,
    MAX(milliseconds) FILTER (WHERE rank=(9*population+9)/10)/1000 AS p90Seconds
  FROM ranked GROUP BY metric
)
SELECT metric,count,medianSeconds,p90Seconds FROM totals
UNION ALL SELECT 'requests',COUNT(*),NULL,NULL FROM cohort`

export async function readResponseResolution(db: D1Database, window: TimingWindow): Promise<TimingReport> {
  const { results } = await db.prepare(sql).bind(window.from, window.to).all<TimingMetric & { metric: string }>()
  const metrics = new Map(results.map(({ metric, ...values }) => [metric, values]))
  const empty = { count: 0, medianSeconds: null, p90Seconds: null }
  return {
    window,
    requests: metrics.get('requests')?.count ?? 0,
    response: metrics.get('response') ?? empty,
    resolution: metrics.get('resolution') ?? empty,
  }
}
