import type { PennyRuntime } from '../../app/runtime'
import { returnLinkDomain } from '../auth/return-link-address'
import { toldPrefix } from '../evidence/case-service'
import { joined, reportedNotes, updates } from '../imports/waiting'
import { stoppedImports } from '../imports/stopped-people'
import { stopAddress } from '../notifications/company-stops'
import { eligibleRecipient } from '../notifications/eligibility'
import { heldPeople } from '../notifications/stops'
import { ownRecord } from '../requests/joined-records'
import { mailState, type MailState } from './audience'

export const askersPage = 100

// Status updates that said the same as the newest one. A correction or a joined duplicate is not fresh news.
const current = 'current AS (SELECT id FROM updates WHERE status=(SELECT status FROM updates ORDER BY publishedAt DESC,id DESC LIMIT 1))'
const asked = `asked AS (SELECT requester_id,MIN(at) AS since,MAX(part) AS part FROM (
   SELECT requester_id,created_at AS at,3 AS part FROM request_votes WHERE request_id=?1
   UNION ALL SELECT author_requester_id,created_at,2 FROM requests WHERE id IN (SELECT origin_id FROM joined) AND author_requester_id IS NOT NULL AND withdrawn_at IS NULL
   UNION ALL SELECT requester_id,created_at,1 FROM request_follows WHERE request_id=?1)
  WHERE requester_id NOT IN (SELECT source_requester_id FROM requester_identity_merges) GROUP BY requester_id)`
const permission = `SELECT 1 FROM requester_update_permissions p JOIN requester_addresses held ON held.id=p.requester_address_id
  WHERE p.requester_id=n.requester_id AND p.request_id IN (SELECT origin_id FROM joined)`
const people = `SELECT n.requester_id AS customerId,person.display_name AS name,n.since,n.part,person.blocked_at IS NOT NULL AS blocked,
 (SELECT json_object('email',own.email,'verified',own.verified_at IS NOT NULL) FROM requester_addresses own WHERE own.requester_id=n.requester_id AND own.email NOT LIKE '%@${returnLinkDomain}'
   ORDER BY ${ownRecord('own.id')} DESC,own.suppressed_at IS NOT NULL,own.verified_at IS NULL,own.verified_at DESC,own.id LIMIT 1) AS address,
 (SELECT json_group_array(json_object('id',id,'name',name)) FROM (SELECT account.id,account.name FROM accounts account WHERE account.id IN (
   SELECT account_id FROM requester_account_links WHERE requester_id=n.requester_id
   UNION SELECT e.account_id FROM penny_proxy_votes proxy JOIN evidence_items e ON e.id=proxy.evidence_id WHERE proxy.requester_id=n.requester_id AND proxy.request_id IN (SELECT origin_id FROM joined)) ORDER BY account.name,account.id)) AS accounts,
 (SELECT json_group_array(json_object('source',source,'sourceUrl',source_url,'evidenceId',evidence_id,'recordedAt',created_at)) FROM (
   SELECT source,source_url,evidence_id,created_at FROM penny_proxy_votes WHERE requester_id=n.requester_id AND request_id IN (SELECT origin_id FROM joined) ORDER BY created_at,request_id)) AS recorded,
 (SELECT json_object('namespace',namespace,'userId',source_id) FROM feedback_import_records WHERE target_kind='users' AND target_id=n.requester_id ORDER BY namespace,source_id LIMIT 1) AS imported,
 EXISTS(SELECT 1 FROM requester_addresses a WHERE ${eligibleRecipient}) AS eligible,
 (EXISTS(SELECT 1 FROM request_follows WHERE requester_id=n.requester_id AND request_id=r.id)
   AND EXISTS(${permission} AND p.revoked_at IS NULL AND p.suppressed_at IS NULL AND held.verified_at IS NOT NULL AND held.suppressed_at IS NULL)) AS permitted,
 EXISTS(${permission} AND p.revoked_at IS NOT NULL) AS withdrawn,
 (EXISTS(SELECT 1 FROM requester_notification_preferences WHERE requester_id=n.requester_id AND muted_at IS NOT NULL)
   OR EXISTS(SELECT 1 FROM request_notification_mutes WHERE requester_id=n.requester_id AND request_id IN (SELECT origin_id FROM joined))
   OR EXISTS(SELECT 1 FROM request_follows WHERE requester_id=n.requester_id AND request_id=r.id AND muted_at IS NOT NULL)) AS unsubscribed,
 EXISTS(SELECT 1 FROM requester_addresses WHERE requester_id=n.requester_id AND suppressed_at IS NOT NULL) AS suppressed,
 (SELECT COALESCE(f.state,batch.state,CASE WHEN i.restoration_hold_at IS NULL THEN 'queued' ELSE 'held' END) FROM notification_intents i
   LEFT JOIN notification_batches batch ON batch.id=i.batch_id LEFT JOIN notification_delivery_facts f ON f.batch_id=batch.id
   WHERE i.requester_id=n.requester_id AND i.event_id IN (SELECT id FROM current) ORDER BY COALESCE(f.state,batch.state,'') IN ('failed','suppressed'),i.created_at DESC LIMIT 1) AS emailed,
 (SELECT MAX(at) FROM (
   SELECT note.created_at AS at FROM request_notes note WHERE note.request_id IN (SELECT origin_id FROM joined) AND instr(note.body,n.requester_id)>0
     AND (NOT EXISTS(SELECT 1 FROM current) OR EXISTS(SELECT 1 FROM current u WHERE instr(note.body,u.id)>0))
   UNION ALL SELECT v.occurred_at FROM current u JOIN penny_case_events v ON v.operation='respond' AND substr(v.body,1,length(?2)+length(u.id)+1)=?2||u.id||char(10)
     JOIN penny_support_cases ticket ON ticket.source=v.source AND ticket.case_ref=v.case_ref JOIN evidence_items e ON e.id=ticket.evidence_id WHERE e.requester_id=n.requester_id)) AS toldAt
 FROM asked n JOIN requesters person ON person.id=n.requester_id JOIN requests r ON r.id=?1 JOIN boards b ON b.id=r.board_id
 LEFT JOIN requesters author ON author.id=r.author_requester_id ORDER BY n.since,n.requester_id LIMIT ${askersPage} OFFSET ?3`

interface Row {
  customerId: string; name: string; since: string; part: number; blocked: number; address: string | null
  accounts: string; recorded: string; imported: string | null; eligible: number; permitted: number
  withdrawn: number; unsubscribed: number; suppressed: number; emailed: string | null; toldAt: string | null
}
type Teller = { whoTells: 'penny' | 'you' | 'nobody'; reason: string | null }

/** Penny's own rules decide what Penny sends. "you" only says that Penny will not and knows no objection. */
function teller(row: Row, email: string | null, mail: MailState, final: boolean): Teller {
  if (row.blocked) return { whoTells: 'nobody', reason: 'blocked' }
  if (row.unsubscribed) return { whoTells: 'nobody', reason: 'unsubscribed' }
  if (row.withdrawn && !row.permitted) return { whoTells: 'nobody', reason: 'permission_withdrawn' }
  if (row.suppressed && !row.permitted) return { whoTells: 'nobody', reason: 'address_suppressed' }
  const undelivered = row.emailed === 'failed' || row.emailed === 'suppressed'
  // Mail that left, waits or has an unknown outcome is Penny's. Writing as well could tell them twice.
  if (row.emailed && !undelivered) return { whoTells: 'penny', reason: row.emailed === 'queued' && mail !== 'ready' ? mail : null }
  if (!row.permitted) return { whoTells: 'you', reason: email ? 'no_permission' : 'no_address' }
  if (!row.eligible) return { whoTells: 'you', reason: 'request_not_public' }
  if (mail !== 'ready' && mail !== 'postal_address_missing') return { whoTells: 'you', reason: mail }
  if (undelivered && final) return { whoTells: 'you', reason: 'delivery_failed' }
  return { whoTells: 'penny', reason: mail === 'ready' ? null : mail }
}

/** Everyone behind a request, joined duplicates included, and who is to tell each of them. */
export async function requestAskers(runtime: PennyRuntime, db: D1Database, requestId: string, page: number) {
  const request = (await db.prepare(`SELECT r.id,r.slug FROM requests r WHERE r.id=(SELECT canonical_id FROM request_canonical_roots WHERE origin_id=?)`)
    .bind(requestId).first<{ id: string; slug: string }>())!
  const [count, latest, rows, notes] = await db.batch<Record<string, unknown>>([
    db.prepare(`WITH ${joined},${asked} SELECT COUNT(*) AS n FROM asked`).bind(request.id),
    db.prepare(`WITH ${joined},${updates} SELECT id AS updateId,status,publishedAt FROM updates ORDER BY publishedAt DESC,id DESC LIMIT 1`).bind(request.id),
    db.prepare(`WITH ${joined},${updates},${current},${asked} ${people}`).bind(request.id, toldPrefix, (page - 1) * askersPage),
    db.prepare(reportedNotes).bind(request.id),
  ])
  const found = rows.results as unknown as Row[]
  const [imports, held] = await Promise.all([stoppedImports(db, found.flatMap(row => row.imported ? [row.customerId] : [])),
    heldPeople(db, found.flatMap(row => row.address ? [(JSON.parse(row.address) as { email: string }).email] : []))])
  const mail = await mailState(runtime), total = Number(count.results[0].n)
  const latestUpdate = (latest.results[0] ?? null) as { updateId: string; status: string; publishedAt: string } | null
  const final = latestUpdate?.status === 'shipped' || latestUpdate?.status === 'declined'
  return {
    slug: request.slug, mail, latestUpdate, total, page, nextPage: page * askersPage < total ? page + 1 : null,
    people: found.map(row => {
      const address = row.address ? JSON.parse(row.address) as { email: string; verified: number } : null
      const stopped = imports.has(row.customerId) || held.has(stopAddress(address?.email) ?? '')
      return {
        customerId: row.customerId, name: row.name, email: address?.email ?? null, emailVerified: Boolean(address?.verified),
        accounts: JSON.parse(row.accounts), recorded: JSON.parse(row.recorded), imported: row.imported ? JSON.parse(row.imported) : null,
        asked: row.part === 3 ? 'voter' : row.part === 2 ? 'author' : 'follower', since: row.since,
        ...teller(stopped ? { ...row, unsubscribed: 1 } : row, address?.email ?? null, mail, final), emailed: row.emailed, toldAt: row.toldAt,
      }
    }),
    reported: notes.results,
    handoff: (latestUpdate ? '' : 'Penny has published no status here, so it has told nobody. If the request is public, publish the status first and read this again. ')
      + 'Write only to people with whoTells you and no toldAt, whom reported does not name and your company may still contact. Penny knows only the objections made to Penny. '
      + `Then call penny.notes.add with each customerId${latestUpdate ? `, the updateId ${latestUpdate.updateId}` : ''} and where you wrote, so that toldAt shows it.`,
  }
}
