import { toldPrefix } from '../evidence/case-service'
import { heldAnswer } from '../notifications/stops'

interface Told { updateId: string; status: string; at: string; source: string; caseRef: string }
export interface TicketFacts {
  case: { status: string; revision: number } | null
  customerId: string | null; told: Told[]; emailed: string | null
  /** When and where this customer said stop, unless they wrote this ticket after it. */
  stopped?: string
}

// "told" is the caller's own report on the private case, never proof of
// delivery. It follows the customer across every case linked to the request.
// Nobody hears again because the request they heard about was later joined to this one.
const facts = `WITH joined AS (SELECT origin_id FROM request_canonical_roots WHERE canonical_id=?1), updates AS (
   SELECT id,public_status AS status FROM request_status_updates WHERE request_id IN (SELECT origin_id FROM joined)
   UNION ALL SELECT rh.id,rv.public_status FROM roadmap_update_histories rh JOIN roadmap_update_versions rv ON rv.id=rh.version_id WHERE rh.request_id IN (SELECT origin_id FROM joined)
 ) SELECT e.id AS evidenceId, e.requester_id AS customerId, e.observed_at AS askedAt, k.source,
 (SELECT json_group_array(email) FROM requester_addresses WHERE requester_id=e.requester_id) AS emails,
 COALESCE((SELECT status FROM penny_case_events WHERE source=k.source AND case_ref=k.case_ref ORDER BY revision DESC LIMIT 1),'open') AS caseStatus,
 COALESCE((SELECT MAX(revision) FROM penny_case_events WHERE source=k.source AND case_ref=k.case_ref),0) AS caseRevision,
 (SELECT json_group_array(json_object('updateId',t.updateId,'status',t.status,'at',t.at,'source',t.source,'caseRef',t.case_ref)) FROM (
   SELECT u.id AS updateId,u.status,v.occurred_at AS at,v.source,v.case_ref FROM updates u JOIN penny_case_events v ON v.operation='respond' AND substr(v.body,1,length(?2)+length(u.id)+1)=?2||u.id||char(10)
   WHERE (v.source=k.source AND v.case_ref=k.case_ref) OR EXISTS(
     SELECT 1 FROM penny_support_cases sc JOIN evidence_items other ON other.id=sc.evidence_id
     JOIN request_evidence_links ol ON ol.evidence_id=other.id AND ol.request_id=l.request_id
     WHERE sc.source=v.source AND sc.case_ref=v.case_ref AND other.requester_id=e.requester_id)
   ORDER BY v.occurred_at,v.id) t) AS told,
 (SELECT COALESCE(f.state,b.state,CASE WHEN i.restoration_hold_at IS NULL THEN 'queued' ELSE 'held' END) FROM notification_intents i
   LEFT JOIN notification_batches b ON b.id=i.batch_id LEFT JOIN notification_delivery_facts f ON f.batch_id=b.id
   WHERE i.requester_id=e.requester_id AND i.event_id IN (SELECT id FROM updates WHERE status=(SELECT status FROM updates WHERE id=?3))
   ORDER BY i.event_id!=?3,i.address_id LIMIT 1) AS emailed
 FROM request_evidence_links l JOIN evidence_items e ON e.id=l.evidence_id
 LEFT JOIN penny_support_cases k ON k.evidence_id=e.id
 WHERE l.request_id=?1 AND e.id IN (SELECT value FROM json_each(?4))`

export async function ticketFacts(db: D1Database, requestId: string, updateId: string | undefined, evidenceIds: string[]) {
  const { results } = await db.prepare(facts).bind(requestId, toldPrefix, updateId ?? null, JSON.stringify(evidenceIds))
    .all<{ evidenceId: string; customerId: string | null; source: string | null; caseStatus: string; caseRevision: number; told: string; emailed: string | null; askedAt: string; emails: string }>()
  return new Map(await Promise.all(results.map(async row => {
    const stopped = await heldAnswer(db, JSON.parse(row.emails) as string[], row.askedAt)
    return [row.evidenceId, {
      case: row.source ? { status: row.caseStatus, revision: row.caseRevision } : null,
      customerId: row.customerId, told: JSON.parse(row.told) as Told[], emailed: row.emailed, ...(stopped ? { stopped } : {}),
    }] as const
  })))
}
export const stopHandoff = (stopped: string) => `${stopped} An update on this older ticket is a letter, so do not write to them. Answer only if they ask again.`

export function ticketHandoff(ticket: { source: string; caseRef: string; status: string }, { told, emailed, stopped }: TicketFacts) {
  const done = told.findLast(item => item.status === ticket.status)
  if (done) return `Already told about this status on ${done.at} in ${done.source} ${done.caseRef}. Do not send it again.`
  if (stopped) return stopHandoff(stopped)
  if (emailed && !['suppressed', 'failed', 'held'].includes(emailed))
    return `This customer follows the request, so Penny's own email already carries this update (${emailed}). A ticket reply would tell them twice.`
  return `Answer in ${ticket.source} on ticket ${ticket.caseRef} with that tool's own reply. Read the ticket first. Then call penny.cases.update with operation respond, request.updateId as updateId and the reply ID in body.`
}
