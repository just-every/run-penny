import { lastSafePage } from '../workspace/list-query'
import { z } from 'zod'
import { ToolRefusal } from '../../../../base/modules/agent-door/index.ts'
import { id, nativeTool, objectResult } from './definition'
import { moderateNativeRequest } from '../requests/native-moderation'
import { statusDeliveries } from '../notifications/status-deliveries'
import { mergeEffectSql } from '../requests/merge-notices'
import { RequestMergeRepository, type MergeExpectation } from '../requests/merge-repository'
import { requestStatusExpression } from '../requests/status-sql'
import { requestRecord } from './read-tools'
import { recordProxyVote } from '../requests/proxy-votes'
import { publicRequestPredicate } from '../requests/publication-predicate'
import { attributeCustomer } from '../evidence/write-service'

async function subject(db: D1Database, slug: string) {
  const request = await db.prepare(`SELECT r.id, b.slug AS boardSlug, r.updated_at AS revision
    FROM requests r JOIN boards b ON b.id=r.board_id
    WHERE r.slug=? AND b.visibility='public' AND b.archived_at IS NULL`)
    .bind(slug).first<{id:string; boardSlug:string; revision:string}>()
  if (!request) throw new ToolRefusal('resource_unavailable')
  return request
}

const mergeInput = z.object({ slug: id, revision: id, operation: z.enum(['merge','unmerge']).default('merge'),
  targetSlug: id.optional(), notifySubscribers: z.boolean().default(true) })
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

export const requestTools = [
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
    description: 'Count a customer who asked elsewhere, once per request, and name them on their evidence. Pass requesterId, or contact with displayName and email from the support tool. An address Penny already knows selects that customer. Give source, such as the ticket, and evidenceId. This verifies no identity and grants no email permission.',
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
    title: 'Approve a held feedback request',
    description: 'Publish a held request on its existing public board. Supply reviewed public wording and the revision from penny.requests.get. The author is shown as Requester. Subscribed authors receive a publication notice.',
    scope: 'moderation:write', clauses: ['REQ-005','SURFACE-003'], classes: ['external'],
    input: z.object({ slug: id, revision: id, verdict: z.literal('approved'),
      title: z.string().trim().min(1).max(200), description: z.string().trim().min(1).max(10000) }),
    output: objectResult,
    classify: async () => [{ class: 'external', facts: { measure: 1, counterparty: 'public' } }],
    target: async ({ slug }, { db }) => ({ kind: 'request', id: (await subject(db, slug)).id }),
    summary: async ({ slug, title, description }, { db }) => {
      const request = await subject(db, slug)
      return { target: { id: request.id, name: title },
        items: [description, 'Publish as Requester on ' + request.boardSlug, 'Notify the subscribed author'] }
    },
    run: async ({ slug, revision, verdict, title, description }, { db, actor }) => {
      const request = await subject(db, slug)
      if (revision !== request.revision) throw new ToolRefusal('revision_conflict')
      const published = await moderateNativeRequest({ database: { binding: db } }, actor, slug, {
        verdict, title, description, boardSlug: request.boardSlug, displayName: 'Requester',
      }, revision)
      return { slug, moderationState: verdict, revision: published }
    },
  }),
  nativeTool({
    name: 'penny.requests.deliveries',
    title: 'Read status update deliveries',
    description: 'Read the latest direct status update or pass its updateId. Returns totals and a page of 50 anonymous recipient outcomes including the submitter. Accepted means transport acceptance. Delivered requires provider confirmation. Unknown is held without automatic retry.',
    scope: 'workspace:read', readOnly: true, clauses: ['NOTIFY-005','REL-006'],
    input: z.object({ slug: id, updateId: id.optional(), page: z.number().int().min(1).max(lastSafePage(50)).default(1) }),
    output: objectResult,
    target: async ({ slug }, { db }) => ({ kind: 'request', id: (await subject(db, slug)).id }),
    run: async ({ slug, updateId, page }, { db }) => {
      const report = await statusDeliveries(db, slug, updateId, page)
      if (!report) throw new ToolRefusal('resource_unavailable')
      return report
    },
  }),
]
