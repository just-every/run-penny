import { lastSafePage } from '../workspace/list-query'
import { z } from 'zod'
import type { PennyRuntime } from '../../app/runtime'
import { ToolRefusal } from '../../../../base/modules/agent-door/index.ts'
import { id, nativeTool, objectResult } from './definition'
import { moderateNativeRequest } from '../requests/native-moderation'
import { moderateRequest } from '../requests/moderation-repository'
import { askReporter } from '../requests/reporter-question'
import { approvalAudience, authorReach, mailState, type MailState } from './audience'
import { statusDeliveries } from '../notifications/status-deliveries'
import { mergeEffectSql } from '../requests/merge-notices'
import { RequestMergeRepository, type MergeExpectation } from '../requests/merge-repository'
import { requestStatusExpression } from '../requests/status-sql'
import { requestRecord } from './read-tools'
import { recordProxyVote } from '../requests/proxy-votes'
import { publicRequestPredicate } from '../requests/publication-predicate'
import { attributeCustomer } from '../evidence/write-service'
import { importedWaitingCount } from '../imports/waiting'

async function subject(db: D1Database, slug: string) {
  const request = await db.prepare(`SELECT r.id, r.slug, r.title, b.slug AS boardSlug, r.updated_at AS revision,
    r.moderation_state='awaiting_review' AND r.published_at IS NULL AS held, ${onPortal} AS visible, r.public_author_display_name AS publicName
    FROM requests r JOIN boards b ON b.id=r.board_id
    WHERE r.slug=? AND b.visibility='public' AND b.archived_at IS NULL`)
    .bind(slug).first<{id:string; slug:string; title:string; boardSlug:string; revision:string; held:number; visible:number; publicName:string|null}>()
  if (!request) throw new ToolRefusal('resource_unavailable')
  return request
}

const mergeInput = z.object({ slug: id, revision: id, operation: z.enum(['merge','unmerge']).default('merge'),
  targetSlug: id.optional(), notifySubscribers: z.boolean().default(true) })
type Subject = Awaited<ReturnType<typeof subject>>
const decision = z.object({ slug: id, revision: id, verdict: z.enum(['approved','rejected']),
  title: z.string().trim().min(1).max(200).optional(), description: z.string().trim().min(1).max(10000).optional(),
  reason: z.string().trim().min(1).max(2000).optional(), notifyAuthor: z.boolean().default(false) })
const invalid = (reason: string) => new ToolRefusal('invalid_arguments', undefined, { reason })
/** Said before anyone is asked to approve. */
function checkDecision({ verdict, title, description, reason, notifyAuthor }: z.output<typeof decision>) {
  if (verdict === 'rejected' && !reason) throw invalid('Give the reason. The author can always read it in Your feedback, and notifyAuthor also emails it.')
  if (verdict === 'approved' && (!title || !description)) throw invalid('Give the reviewed public title and description.')
  if (verdict === 'approved' && notifyAuthor) throw invalid('notifyAuthor sends a rejection reason. A subscribed author is told of a first approval without it.')
}
/** Why a private message would not leave, in words the caller can act on. */
const unreachable: Record<string, string> = {
  no_email_address: 'The customer posted with a return link and gave no email address.', verified_address_missing: 'The customer has no verified email address.',
  address_suppressed: 'Mail to this customer is stopped after a bounce, complaint or block.', all_email_muted: 'The customer opted out of all email.', request_muted: 'The customer opted out of email about this request.',
  consent_missing_or_revoked: 'The customer did not agree to email about this request.', request_no_longer_available: 'The request was withdrawn or merged. Use the request it was merged into.',
  owner_only: 'This installation can only email its owner.', postal_address_missing: 'No customer mail leaves until the owner saves a postal address in Settings.',
  mail_off: 'Mail is turned off on this installation.', mail_configuration_missing: 'Mail is not set up on this installation.',
}
async function messageAuthor(runtime: PennyRuntime, db: D1Database, slug: string) {
  const author = await authorReach(db, slug), mail: MailState = await mailState(runtime)
  const code = !author ? 'no_customer' : author.reason ?? (mail === 'ready' ? null : mail)
  return { author, code, reason: code === null ? null : code === 'no_customer' ? 'No customer posted this request.' : unreachable[code] ?? `The customer cannot be emailed (${code.replaceAll('_', ' ')}).` }
}
const onPortal = "(r.moderation_state='approved' AND r.published_at IS NOT NULL AND r.withdrawn_at IS NULL AND EXISTS(SELECT 1 FROM boards b WHERE b.id=r.board_id AND b.visibility='public'))"
type MergeInput = z.output<typeof mergeInput>

/** The pair a call names, following an earlier merge to the request that survives it. */
async function mergePair(db: D1Database, { slug, operation, targetSlug, notifySubscribers }: MergeInput) {
  const source = await db.prepare(`SELECT r.id,r.title,r.updated_at AS revision,r.merged_into_request_id AS mergedInto,${onPortal} AS visible FROM requests r WHERE r.slug=?`)
    .bind(slug).first<{ id: string; title: string; revision: string; mergedInto: string | null; visible: number }>()
  if (!source) throw new ToolRefusal('resource_unavailable')
  if (operation === 'merge' && !targetSlug) throw new ToolRefusal('invalid_arguments', undefined, { field: 'targetSlug', reason: 'Name the request to keep.' })
  if (operation === 'merge' && source.mergedInto) throw new ToolRefusal('invalid_arguments', undefined, { reason: 'Already merged. Use operation unmerge to restore it.' })
  if (operation === 'unmerge' && !source.mergedInto) throw new ToolRefusal('invalid_arguments', undefined, { reason: 'This request is not merged.' })
  const target = await db.prepare(`SELECT r.id,r.slug,r.title,r.moderation_state AS moderationState,${requestStatusExpression} AS status,${onPortal} AS visible
    FROM requests r WHERE r.id=(SELECT root.canonical_id FROM request_canonical_roots root JOIN requests named ON named.id=root.origin_id WHERE ${operation === 'merge' ? 'named.slug=?' : 'named.id=?'})`)
    .bind(operation === 'merge' ? targetSlug! : source.mergedInto!).first<{ id: string; slug: string; title: string; moderationState: string; status: string; visible: number }>()
  if (!target) throw new ToolRefusal('resource_unavailable')
  // An unmerge is checked against the request it was joined to and never sends a notice.
  const effect = (await db.prepare(mergeEffectSql).bind(source.id, operation === 'merge' ? target.id : source.mergedInto!)
    .first<Omit<MergeExpectation, 'revision'>>())!
  const recipients = operation === 'merge' && notifySubscribers ? effect.recipients : 0
  const classes = effect.isPublic || recipients
    ? [{ class: 'external' as const, facts: { measure: Math.max(1, recipients), counterparty: effect.isPublic ? 'public' as const : 'known' as const } }]
    : [{ class: 'standard' as const, facts: { measure: 1 } }]
  return { source, target, effect, recipients, classes }
}

async function voteSubject(db: D1Database, slug: string) {
  const request = await db.prepare(`SELECT r.id, r.title, b.visibility='public' AND ${publicRequestPredicate} AS visible
    FROM requests r JOIN boards b ON b.id=r.board_id LEFT JOIN requesters author ON author.id=r.author_requester_id
    WHERE r.slug=? AND r.withdrawn_at IS NULL AND r.merged_into_request_id IS NULL`)
    .bind(slug).first<{ id: string; title: string; visible: number }>()
  if (!request) throw new ToolRefusal('resource_unavailable')
  return request
}

async function decisionItems(runtime: PennyRuntime, db: D1Database, request: Subject, input: z.output<typeof decision>) {
  if (input.verdict === 'approved') {
    const { count } = await approvalAudience(db, request)
    return [input.description!, `Publish as ${request.publicName ?? 'Requester'} on ${request.boardSlug}`, count ? `Email ${count} subscribed customer${count === 1 ? '' : 's'}` : 'No email']
  }
  const told = input.notifyAuthor ? await messageAuthor(runtime, db, request.slug) : null
  return [request.visible ? 'Hide this public request from the portal' : 'Reject without publishing', `Reason the author can read: ${input.reason}`,
    !told ? 'No email' : told.reason ? `No email. ${told.reason}` : 'Email the reason to its author only']
}
export const requestTools = (runtime: PennyRuntime) => [
  nativeTool({
    name: 'penny.requests.merge',
    title: 'Merge a duplicate request or restore it',
    description: 'Join the duplicate named by slug to the request to keep, targetSlug. Votes, followers, evidence and comments move there and each customer counts once. The duplicate page then leads to it. Keep a published target when the duplicate is published, or it leaves the portal until the target is published. Both boards need the same visibility. Subscribers new to the target are told by email unless notifySubscribers is false. Use the duplicate revision from penny.requests.get. Operation unmerge restores the duplicate from its slug and current revision and sends nothing.',
    scope: 'merges:write', clauses: ['REQ-008','REQ-009','NOTIFY-012','SURFACE-003'], classes: ['standard','external'],
    input: mergeInput, output: objectResult,
    classify: async (input, { db }) => (await mergePair(db, input)).classes,
    target: async ({ slug }, { db }) => ({ kind: 'request', id: (await requestRecord(db, slug)).id }),
    summary: async (input, { db }) => {
      const { source, target, recipients } = await mergePair(db, input)
      return { target: { id: source.id, name: source.title }, items: [
        `${input.operation === 'merge' ? 'Merge into' : 'Restore from'} ${target.title}`, target.slug,
        ...(input.operation === 'merge' ? [recipients ? `Email ${recipients} subscribed customer${recipients === 1 ? '' : 's'}` : 'No email'] : []),
        ...(input.operation === 'merge' && source.visible && !target.visible ? ['The public request leaves the portal until the kept request is published'] : []),
      ] }
    },
    run: async (input, { db, actor }, context) => {
      const { source, target, effect, recipients, classes } = await mergePair(db, input)
      if (input.revision !== source.revision) throw new ToolRefusal('revision_conflict')
      const admitted = await db.prepare("SELECT json_extract(row,'$.classes[0]') AS class FROM agent_door_audit WHERE id=?").bind(context.operationId).first<string>('class')
      const decided = admitted ? JSON.parse(admitted) as { class: string; facts: { measure: number; counterparty?: string } } : null
      if (!decided) throw new ToolRefusal('policy_unavailable')
      const [current] = classes
      if (decided.class !== current.class || decided.facts.measure !== current.facts.measure || decided.facts.counterparty !== ('counterparty' in current.facts ? current.facts.counterparty : undefined)) throw new ToolRefusal('revision_conflict')
      const at = new Date(context.now()).toISOString(), repository = new RequestMergeRepository({ binding: db })
      const expected = { revision: source.revision, ...effect }
      if (input.operation === 'merge') await repository.merge(input.slug, target.slug, actor, at, input.notifySubscribers, expected)
      else await repository.unmerge(input.slug, actor, at, expected)
      const { id: _id, visible: _visible, ...kept } = target
      return { slug: input.slug, operation: input.operation, target: kept, revision: at, noticeRecipients: recipients }
    },
  }),
  nativeTool({
    name: 'penny.votes.record_proxy',
    title: 'Attach a customer who asked to a request',
    description: 'Count a customer who asked elsewhere, once per request, and name them on their evidence. Pass requesterId, or contact with displayName and email from the support tool. An address Penny already knows selects that customer. Give source, such as the ticket, and evidenceId. This verifies no identity and grants no email permission, so Penny will not email them. When the work ships, penny.requests.askers gives the address back.',
    scope: 'votes:write', clauses: ['CAP-014'], classes: ['standard', 'external'],
    input: z.object({ slug: id, requesterId: id.optional(), contact: z.object({ displayName: z.string().trim().min(1).max(160), email: z.email().max(254).optional() }).optional(),
      source: z.string().trim().min(1).max(2000), evidenceId: id.optional() }),
    output: { type: 'object', properties: { requesterId: { type: 'string' }, created: { type: 'boolean' } }, required: ['requesterId', 'created'] },
    // A vote on a published request can change its public total.
    classify: async ({ slug }, { db }) => (await voteSubject(db, slug)).visible
      ? [{ class: 'external', facts: { measure: 1, counterparty: 'public' } }] : [{ class: 'standard', facts: { measure: 1 } }],
    target: async ({ slug }, { db }) => ({ kind: 'request', id: (await voteSubject(db, slug)).id }),
    summary: async (input, { db }) => {
      const request = await voteSubject(db, input.slug)
      return { target: { id: request.id, name: request.title }, items: ['Record one vote for a customer', input.source,
        ...(input.requesterId ? [input.requesterId] : []), ...(input.contact ? [input.contact.displayName, input.contact.email ?? 'No address'] : []),
        ...(input.evidenceId ? [input.evidenceId] : [])] }
    },
    run: async ({ slug, contact, ...input }, { db, actor }) => {
      if (Boolean(input.requesterId) === Boolean(contact)) throw new ToolRefusal('invalid_arguments', 'Pass requesterId or contact, not both.', { reason: 'Pass requesterId or contact, not both.' })
      const known = contact?.email ? await db.prepare('SELECT requester_id FROM requester_addresses WHERE lower(email)=lower(?)').bind(contact.email).first<string>('requester_id') : null
      const requesterId = input.requesterId ?? known ?? undefined
      // Check before counting anyone: one excerpt names one customer.
      const named = input.evidenceId ? await db.prepare('SELECT requester_id FROM evidence_items WHERE id=?').bind(input.evidenceId).first<string>('requester_id') : null
      if (named && named !== requesterId) throw new ToolRefusal('revision_conflict', 'This excerpt already names another customer.', { reason: 'This excerpt already names another customer.', requesterId: named })
      const recorded = await recordProxyVote(db, slug, { ...input, requesterId, ...(requesterId ? {} : { contact }) }, actor)
      if (input.evidenceId) await attributeCustomer(db, input.evidenceId, recorded.requesterId, actor, new Date().toISOString())
      return recorded
    },
  }),
  nativeTool({
    name: 'penny.moderation.decide',
    title: 'Approve, reject or take down a feedback request',
    description: 'Verdict approved publishes a request on its existing public board. Supply reviewed public title and description. The author is shown as Requester, and a subscribed author is emailed the first time. Verdict rejected with a reason keeps a held request private or takes a public one off the portal. The author can always read the reason in Your feedback, so write it for them. Nobody is emailed unless notifyAuthor is true, which sends it to the author alone, if they can be emailed. Votes, followers and evidence stay, and approving again restores it. Use the revision from penny.requests.get. Only the visitor can withdraw their post. For requests imported from another product use penny.moderation.publish_imported.',
    scope: 'moderation:write', clauses: ['REQ-005','REQ-030','SURFACE-003'], classes: ['standard','external'],
    input: decision, output: objectResult,
    classify: async (input, { db }) => {
      checkDecision(input)
      const { visible } = await subject(db, input.slug)
      if (input.verdict === 'rejected' && !visible && !input.notifyAuthor) return [{ class: 'standard', facts: { measure: 1 } }]
      return [{ class: 'external', facts: { measure: 1, counterparty: input.verdict === 'approved' || visible ? 'public' : 'known' } }]
    },
    target: async ({ slug }, { db }) => ({ kind: 'request', id: (await subject(db, slug)).id }),
    summary: async (input, { db }) => {
      const request = await subject(db, input.slug)
      return { target: { id: request.id, name: input.title ?? request.title }, items: await decisionItems(runtime, db, request, input) }
    },
    run: async (input, { db, actor }) => {
      checkDecision(input)
      const { slug, revision, verdict, title, description, reason, notifyAuthor } = input
      const request = await subject(db, slug)
      if (revision !== request.revision) throw new ToolRefusal('revision_conflict')
      if (verdict === 'rejected' || !request.held) {
        const told = notifyAuthor ? await messageAuthor(runtime, db, slug) : null, at = new Date().toISOString()
        await moderateRequest({ binding: db }, { slug, verdict, expectedRevision: revision, operatorId: actor, now: at,
          ...(verdict === 'rejected' ? { reason, notifyAuthor: Boolean(told && !told.reason) } : { title, description, publicAuthorDisplayName: request.publicName ?? 'Requester' }) })
        return { slug, moderationState: verdict, revision: at, onPortal: verdict === 'approved', authorEmail: told && !told.reason ? 'queued' : 'none', ...(told?.reason ? { authorEmailReason: told.reason } : {}) }
      }
      const published = await moderateNativeRequest({ database: { binding: db } }, actor, slug, {
        verdict, title, description, boardSlug: request.boardSlug, displayName: 'Requester',
      }, revision)
      return { slug, moderationState: verdict, revision: published }
    },
  }),
  nativeTool({
    name: 'penny.requests.ask',
    title: 'Ask the customer for a missing detail',
    description: 'Email one private question to the customer who posted a request, under the consent and mail rules of their request. Name the feature in the question, because the email does not repeat the request. The customer answers by editing the request, so read context.edits in penny.requests.get later. The question is kept as a private note. Refused with the reason when the customer has no address, opted out or cannot be emailed. Check wouldEmail.author in penny.requests.get first and use its revision.',
    scope: 'questions:write', clauses: ['REQ-030','REQ-032','NOTIFY-004','SURFACE-003'], classes: ['external'],
    input: z.object({ slug: id, revision: id, question: z.string().trim().min(1).max(2000) }), output: objectResult,
    classify: async ({ slug }, { db }) => {
      await subject(db, slug)
      const { reason } = await messageAuthor(runtime, db, slug)
      if (reason) throw new ToolRefusal('resource_unavailable', reason, { reason })
      return [{ class: 'external', facts: { measure: 1, counterparty: 'known' } }]
    },
    target: async ({ slug }, { db }) => ({ kind: 'request', id: (await subject(db, slug)).id }),
    summary: async ({ slug, question }, { db }) => {
      const request = await subject(db, slug), author = await authorReach(db, slug)
      return { target: { id: request.id, name: request.title }, items: [question, `Email ${author?.displayName ?? 'the author'} only`] }
    },
    run: async ({ slug, revision, question }, { db, actor }) => {
      const request = await subject(db, slug)
      if (revision !== request.revision) throw new ToolRefusal('revision_conflict')
      return { slug, authorEmail: 'queued', ...await askReporter(db, { slug, revision, question, operatorId: actor, now: new Date().toISOString() }) }
    },
  }),
  nativeTool({
    name: 'penny.requests.deliveries',
    title: 'Read status update deliveries',
    description: 'Read the latest direct status update or pass its updateId. Returns totals and a page of 50 anonymous recipient outcomes including the submitter. Accepted means transport acceptance. Delivered requires provider confirmation. Unknown is held without automatic retry. importedWaiting counts imported voters and authors Penny did not email.',
    scope: 'workspace:read', readOnly: true, clauses: ['NOTIFY-005','REL-006'],
    input: z.object({ slug: id, updateId: id.optional(), page: z.number().int().min(1).max(lastSafePage(50)).default(1) }),
    output: objectResult,
    target: async ({ slug }, { db }) => ({ kind: 'request', id: (await subject(db, slug)).id }),
    run: async ({ slug, updateId, page }, { db }) => {
      const report = await statusDeliveries(db, slug, updateId, page)
      if (!report) throw new ToolRefusal('resource_unavailable')
      const importedWaiting = await importedWaitingCount(db, (await subject(db, slug)).id)
      return importedWaiting ? { ...report, importedWaiting, handoff: 'Penny did not email the imported customers. Read penny.requests.waiting.' } : report
    },
  }),
]
