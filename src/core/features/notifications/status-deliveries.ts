import {explainStops} from './stops'

// A status and its publication notice can share a digest. Start at the status
// intent, never the first event in the batch or all mail for the request.
const selected = `SELECT s.id AS updateId,s.public_status AS status,s.published_at AS publishedAt,
 r.author_requester_id AS author FROM requests r JOIN boards board ON board.id=r.board_id
 JOIN request_status_updates s ON s.request_id=r.id JOIN notification_events e ON e.id=s.id
 WHERE r.slug=? AND board.visibility='public' AND board.archived_at IS NULL
 AND (? IS NULL OR s.id=?) ORDER BY s.publication_version DESC,s.published_at DESC,s.id DESC LIMIT 1`

const audience = `WITH selected AS (${selected}), audience AS (
 SELECT i.requester_id IS s.author AS submitter, i.address_id, (SELECT email FROM requester_addresses WHERE id=i.address_id) AS email,
  COALESCE(f.state,b.state,CASE WHEN i.restoration_hold_at IS NULL THEN 'queued' ELSE 'held' END) AS state,
  b.id AS batch, COALESCE(b.attempt_count,0) AS attempts, b.next_attempt_at,
  CASE WHEN f.state IN ('suppressed','failed') THEN COALESCE((
    SELECT json_extract(m.value_json,'$.status') FROM mail_event_records m
    WHERE m.batch_id=b.id AND m.id LIKE 'mail-events:v1:state:%'
    AND json_extract(m.value_json,'$.status') IN ('bounced','complained','failed','rejected')
    ORDER BY m.updated_at DESC LIMIT 1), f.state)
   WHEN f.state IS NOT NULL THEN NULL
   WHEN i.restoration_hold_at IS NOT NULL THEN 'restored_delivery_review_required'
   ELSE b.failure_reason END AS reason
 FROM selected s JOIN notification_intents i ON i.event_id=s.updateId
 LEFT JOIN notification_batches b ON b.id=i.batch_id
 LEFT JOIN notification_delivery_facts f ON f.batch_id=b.id)`

// The transport, webhook store and address identifiers stay private. An ordinal
// within this update lets the reader follow each outcome across retries.
export async function statusDeliveries(db:D1Database, slug:string, updateId:string|undefined, page:number) {
 const args = [slug, updateId ?? null, updateId ?? null]
 const [update, totals, rows] = await db.batch<Record<string,string|number|null>>([
  db.prepare(`SELECT updateId,status,publishedAt,author IS NOT NULL AS hasSubmitter FROM (${selected})`).bind(...args),
  db.prepare(`${audience} SELECT state,COUNT(*) AS n,MAX(submitter) AS includesSubmitter FROM audience GROUP BY state`).bind(...args),
  db.prepare(`${audience} SELECT ROW_NUMBER() OVER (ORDER BY submitter DESC,address_id) AS recipient,
    submitter,state,reason,email,attempts,CASE WHEN state='queued' THEN next_attempt_at END AS nextAttemptAt
    FROM audience ORDER BY recipient LIMIT 50 OFFSET ?`).bind(...args,(page-1)*50),
 ])
 const record = update.results[0]
 if (!record) return null
 const { hasSubmitter, ...status } = record
 const counts: Record<string,number> = {queued:0,sending:0,accepted:0,delivered:0,suppressed:0,failed:0,unknown:0,held:0}
 for (const row of totals.results) counts[String(row.state)] = Number(row.n)
 const total = Object.values(counts).reduce((a,b)=>a+b,0)
 const submitter = totals.results.find(row=>row.includesSubmitter)?.state ?? (hasSubmitter ? 'not_queued' : null)
 return { ...status, submitter, total, counts, page, nextPage: page*50<total ? page+1 : null,
  recipients: (await explainStops(db,rows.results)).map(({submitter,reason,...row})=>({
   ...row, role: submitter ? 'submitter' : 'follower',
   reason: typeof reason==='string' && /^[a-z][a-z0-9_]{0,63}$/.test(reason) ? reason : null,
  })) }
}
