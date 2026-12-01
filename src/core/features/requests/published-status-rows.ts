// The roadmap publication is sealed. Each request keeps its own public wording
// correction while recipient history keeps the body that was actually published.
export const roadmapStatusIdPattern = /^[0-9a-f]{32}$/u

export const roadmapStatusWording = `COALESCE((
  SELECT edit.body FROM penny_published_roadmap_edits edit
  WHERE edit.history_id=h.id ORDER BY edit.version_number DESC LIMIT 1
),v.body)`

export const roadmapStatusFrom = 'FROM roadmap_update_histories h JOIN roadmap_update_versions v ON v.id=h.version_id'

export function publishedStatusRows(requestIdsSql: string) {
  return `WITH selected AS (${requestIdsSql})
    SELECT request_id,id,public_status AS status,COALESCE(corrected_body,body) AS body,pinned,published_at AS publishedAt
    FROM request_status_updates WHERE request_id IN (SELECT id FROM selected) AND published_at IS NOT NULL
    UNION ALL SELECT h.request_id,h.id,v.public_status,${roadmapStatusWording},0,v.published_at
    ${roadmapStatusFrom} WHERE h.request_id IN (SELECT id FROM selected) AND v.published_at IS NOT NULL`
}
