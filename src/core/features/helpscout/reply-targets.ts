import type { PennyRuntime } from '@/core/app/runtime'
import { digest, NativeError } from '../auth/native-tokens'
import { publicationFlags } from '../ai/drafts'
import { replyWording } from './reply-wording'
import { approvedSql } from './replies'
import { sourceUrl } from './configuration'
import { stopHandoff, ticketFacts, ticketHandoff, type TicketFacts } from './ticket-replies'

// The excerpt's live link selects the feature. Neither a supplied case number,
// a billing link nor the connector's cached request_id can establish that link.
const targets = `WITH approved AS (${approvedSql} AND r.slug=?)
 SELECT p.id,p.slug,p.title,p.status,p.statusId,s.source AS statusSource,
 CASE WHEN s.source='direct' THEN (
   SELECT json_object('id',u.id,'body',u.body) FROM request_status_updates u WHERE u.request_id=p.id
    AND u.public_status=s.status AND u.published_at=s.changed_at
   ORDER BY u.publication_version DESC,u.id DESC LIMIT 1)
 ELSE (
   SELECT json_object('id',rh.id,'body',v.body) FROM roadmap_update_histories rh JOIN roadmap_update_versions v ON v.id=rh.version_id
   JOIN roadmap_request_mappings m ON m.request_id=rh.request_id AND m.roadmap_item_id=v.roadmap_item_id
   JOIN roadmap_publications rp ON rp.id=v.approval_id AND rp.roadmap_item_id=m.roadmap_item_id
   WHERE rh.request_id=p.id AND v.public_status=s.status AND v.published_at IS NOT NULL
    AND v.created_at>=s.changed_at AND v.discarded_at IS NULL AND m.withdrawn_at IS NULL AND m.approved_at IS NOT NULL
    AND rp.approved_at IS NOT NULL AND rp.withdrawn_at IS NULL
    AND (rp.board_id IS NULL OR EXISTS(SELECT 1 FROM boards b WHERE b.id=rp.board_id AND b.visibility='public' AND b.archived_at IS NULL))
   ORDER BY v.version_number DESC LIMIT 1) END AS publication,
 r.public_eta AS publicEta,
 json_array(w.origin,w.epoch,r.board_id,r.published_at,s.public_label,
   (SELECT json_group_array(email) FROM (SELECT lower(email) email FROM requester_addresses WHERE requester_id=e.requester_id ORDER BY id)),
   (SELECT json_group_array(organization_id) FROM (SELECT organization_id FROM penny_helpscout_companies
    WHERE connection_id=h.connection_id AND account_id=e.account_id ORDER BY organization_id))) AS custody,
 e.id AS evidenceId,e.account_id AS accountId,e.requester_id AS requesterId,l.created_at AS linkedAt,l.stance,
 (SELECT id FROM evidence_versions WHERE evidence_id=e.id ORDER BY version_number DESC LIMIT 1) AS versionId,
 k.source,k.case_ref AS caseRef,h.connection_id AS connectionId,h.mailbox_id AS mailboxId,
 h.conversation_id AS conversationId,h.customer_id AS customerId,h.source_hash AS sourceHash,
 h.source_state AS sourceState,h.trigger_kind AS triggerKind,h.request_id AS sidebarRequestId,
 c.owner_id AS ownerId,c.revision AS connectionRevision,c.sidebar_user_id AS userId,
 EXISTS(SELECT 1 FROM oa_operators o JOIN penny_helpscout_secrets t ON t.connection_id=c.id
   WHERE o.id=c.owner_id AND o.version=c.owner_version AND o.role='owner' AND o.status='active'
   AND c.enabled=1 AND c.revision=h.revision AND h.mailbox_id=c.mailbox_id
   AND (h.trigger_kind='sidebar' OR h.capture_tag=c.tag)) AS connected,
 h.state AS captureState,h.failure,
 EXISTS(SELECT 1 FROM requesters a WHERE a.id=e.requester_id AND a.blocked_at IS NULL
   AND NOT EXISTS(SELECT 1 FROM requester_identity_merges WHERE source_requester_id=a.id)) AS activeRequester,
 d.id AS replyId,d.state,d.remote_state AS remote,d.remote_thread_id AS threadId,
 d.draft_revision AS draftRevision,d.draft_source AS draftSource,d.body AS storedBody,
 EXISTS(SELECT 1 FROM penny_helpscout_replies prior WHERE prior.evidence_id=e.id
   AND prior.status_id<>p.statusId AND (prior.remote_state IN ('unknown','restored') OR prior.state IN ('sending','unknown'))) AS uncertain
 FROM approved p JOIN requests r ON r.id=p.id JOIN data_state w ON w.singleton=1
 JOIN penny_request_status s ON s.request_id=p.id
 JOIN request_evidence_links l ON l.request_id=p.id
 JOIN evidence_items e ON e.id=l.evidence_id AND e.source_type='support_conversation'
 LEFT JOIN penny_support_cases k ON k.evidence_id=e.id
 LEFT JOIN penny_helpscout_captures h ON h.evidence_id=e.id
 LEFT JOIN penny_helpscout_connection c ON c.id=h.connection_id
 LEFT JOIN penny_helpscout_replies d ON d.evidence_id=e.id AND d.status_id=p.statusId AND d.request_id=p.id`

interface Row {
  id: string; slug: string; title: string; status: string; statusId: string; statusSource: string
  publication: string | null; publicEta: string | null; custody: string
  evidenceId: string; accountId: string | null; requesterId: string | null; stance: string
  source: string | null; caseRef: string | null; connectionId: string | null; mailboxId: number
  conversationId: number; customerId: number; sourceHash: string; sourceState: string; triggerKind: string
  sidebarRequestId: string | null; ownerId: string; connectionRevision: number; userId: number
  connected: number; captureState: string; failure: string | null; activeRequester: number
  replyId: string | null; state: string | null; remote: string | null; threadId: number | null
  draftRevision: number | null; draftSource: string | null; storedBody: string | null; uncertain: number
}

function blocked(row: Row, sponsor: string, transport: boolean, facts: TicketFacts) {
  // Another support tool holds this conversation. The Help Scout connector cannot reach it.
  if (!row.connectionId && row.source && row.caseRef && !/^helpscout(:|$)/i.test(row.source))
    return ticketHandoff({ source: row.source, caseRef: row.caseRef, status: row.status }, facts)
  if (facts.stopped) return stopHandoff(facts.stopped)
  if (!row.connectionId) return 'Capture the original conversation in Help Scout and link its evidence to this request. A manual case reference cannot select a destination.'
  if (!row.connected || !transport) return 'Ask the owner to check Help Scout transport and reconnect or resume the original mailbox in Feedback settings.'
  if (row.ownerId !== sponsor) return 'Ask the native owner of this Help Scout connection to sponsor the draft.'
  if (row.captureState !== 'done' || row.failure || row.sourceState !== 'current' || !row.sourceHash)
    return 'Review the changed or unavailable source in Help Scout and resolve the capture in Feedback settings.'
  if (row.source !== 'helpscout:' + row.connectionId || row.caseRef !== String(row.conversationId))
    return 'Confirm the support case matches the original Help Scout capture before drafting.'
  if (!row.customerId || !row.activeRequester || !row.accountId)
    return 'Confirm the original customer, active requester and organization mapping before drafting.'
  if (row.stance !== 'supporting' || (row.sidebarRequestId && row.sidebarRequestId !== row.id))
    return 'Check the supporting evidence link and the feature selected in the original sidebar.'
  if (row.remote === 'refused') return 'Help Scout refused the draft operation. Check thread permissions and reconcile in the original conversation.'
  if (row.uncertain || row.remote === 'restored' || (row.state && row.state !== 'draft' && !row.draftRevision))
    return 'Review prior delivery, restored work or held wording with the owner in the original conversation.'
  return null
}

// Every capture on a page belongs to one public request in the same SQL
// snapshot. Resolve the source and segment up to 20,000 units just once.
async function preview(runtime: PennyRuntime, db: D1Database, row: Row, include?: number[]) {
  const update: { id: string; body: string } | null = row.publication && JSON.parse(row.publication)
  const wording = update?.body ?? null
  const url = runtime.configuration.appOrigin + '/portal/feedback/' + row.slug
  // A private value anywhere in the update (even in omitted material)
  // withholds the source, options and body. Check the composed text too.
  const source = [row.title, wording, row.publicEta, url].join('\n')
  const withheld = { unsafe: true, updateId: update?.id, url, wording, suggested: null, shortening: null }
  if ((await publicationFlags(db, source)).length) return withheld
  const { full, suggested, shortening } = replyWording({ ...row, wording }, url, include)
  if ((await publicationFlags(db, [full, suggested].join('\n'))).length) return withheld
  return { unsafe: false, updateId: update?.id, url, wording, suggested, shortening }
}

async function describe(runtime: PennyRuntime, sponsor: string, row: Row, proposed: Awaited<ReturnType<typeof preview>>, facts: TicketFacts) {
  const { replyId, state, remote, threadId, draftRevision, draftSource, storedBody, publication: _publication, publicEta, custody, ...source } = row
  const { unsafe, updateId, url, wording, suggested, shortening } = proposed
  // Keep the 0118 stored source digest readable across a same-store rollback.
  // The tool revision additionally binds workspace, recipient and exact preview.
  const original = { ...source, wording }
  const stamp = await digest(JSON.stringify(original, Object.keys(original).sort()))
  const binding = await digest(JSON.stringify([stamp, custody, sponsor, url, updateId, publicEta]))
  let handoff = blocked(row, sponsor, Boolean(runtime.bindings.PENNY_HELPSCOUT_EGRESS), facts)
  if (draftSource && draftSource !== stamp) handoff = 'The source changed. Reconcile the existing draft in Help Scout.'
  if (!suggested && !draftRevision) handoff ??= shortening?.include.length
    ? 'Select fewer paragraphs or list with include set to [] for just the public status and link.'
    : 'No shorter preview fits. List without include for the full version or review the update with the owner.'
  if (unsafe) handoff = 'Review private values in the public wording before preparing any reply.'
  const revision = await digest(JSON.stringify([binding, replyId, state, remote, threadId, draftRevision, storedBody,
    unsafe, suggested, shortening?.include]))
  const item = {
    evidenceId: row.evidenceId, accountId: row.accountId,
    supportCase: row.source ? { source: row.source, caseRef: row.caseRef } : null,
    ...facts,
    request: { id: row.id, slug: row.slug, status: row.status, statusId: row.statusId, url,
      source: row.statusSource, updateId: updateId ?? null, publicEta: unsafe ? null : publicEta,
      title: unsafe ? null : row.title, wording: unsafe ? null : wording },
    destination: row.connectionId ? { provider: 'helpscout', connectionId: row.connectionId, mailboxId: row.mailboxId,
      conversationId: row.conversationId, url: sourceUrl(row.conversationId), sourceState: row.sourceState } : null,
    revision, suggested, shortening,
    lastReceipt: remote && remote !== 'none' ? { threadId, state: remote, revision: draftRevision } : null,
    handoff: handoff ?? (remote === 'unknown' ? 'Inspect this conversation in Help Scout. Do not retry an uncertain write.' : null),
  }
  return { row, stamp, binding, item, unsafe }
}

/** An empty list must not read as "nobody asked" when the request is only unpublished or internal. */
async function emptyReason(db: D1Database, slug: string) {
  const request = await db.prepare(`SELECT EXISTS(SELECT 1 FROM (${approvedSql} AND r.slug=?)) AS approved,
    (SELECT COUNT(*) FROM request_evidence_links WHERE request_id=x.id) AS linked FROM requests x WHERE x.slug=?`)
    .bind(slug, slug).first<{ approved: number; linked: number }>()
  if (!request) throw new NativeError('not_found', 404)
  return request.approved ? 'No support conversation is linked to this request.'
    : `This request has no public page, so there is no approved wording to send. Linked excerpts: ${request.linked}. Read evidenceIds with penny.requests.get.`
}

export async function replyTargets(runtime: PennyRuntime, db: D1Database, sponsor: string, slug: string, after = '', include?: number[]) {
  const rows = (await db.prepare(targets + ' WHERE e.id>? ORDER BY e.id LIMIT 11').bind(slug, after).all<Row>()).results
  if (!rows.length) return { items: [], next: null, reason: after ? null : await emptyReason(db, slug) }
  const proposed = await preview(runtime, db, rows[0], include)
  const page = rows.slice(0, 10), facts = await ticketFacts(db, rows[0].id, proposed.updateId, page.map(row => row.evidenceId))
  const items = []
  for (const row of page) items.push((await describe(runtime, sponsor, row, proposed, facts.get(row.evidenceId)!)).item)
  return { items, next: rows.length > 10 ? items[9].evidenceId : null, reason: null }
}

export async function replyTarget(runtime: PennyRuntime, db: D1Database, sponsor: string, slug: string, evidenceId: string, include?: number[]) {
  const row = await db.prepare(targets + ' WHERE e.id=?').bind(slug, evidenceId).first<Row>()
  if (!row) throw new NativeError('not_found', 404)
  const proposed = await preview(runtime, db, row, include)
  const facts = await ticketFacts(db, row.id, proposed.updateId, [evidenceId])
  return describe(runtime, sponsor, row, proposed, facts.get(evidenceId)!)
}
