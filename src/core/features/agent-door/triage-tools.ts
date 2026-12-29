import { z } from 'zod'
import { ToolRefusal } from '../../../../base/modules/agent-door/index.ts'
import { refused } from '../../../../base/modules/agent-door/answers.ts'
import { nativeTool, id, text, idResult, okResult, objectResult } from './definition'
import { RequestOperatorRepository } from '../requests/operator-repository'
import { attributeSupportEvidence, recordEvidence, reviewEvidence, linkEvidence } from '../evidence/write-service'
import { editEvidenceWording } from '../evidence/wording'
import { createOperatorRequest, operatorRequestStatuses } from '../requests/operator-context'
import { addInternalNote } from '../discussion/service'
import { setItemOwner } from '../ownership/repository'
import { CatalogWriteService } from '../catalog/write-service'
import { evidenceRecord, requestRecord } from './read-tools'
import { supportCase } from '../evidence/support-case'
import { evidenceLink } from './resources'
import { snoozeEvidence } from '../triage/snooze'
import { publishStatusUpdate } from '../requests/status-publication'
import { statusPublicationSchema } from '../requests/status-schema'
import { statusAudience } from '../notifications/eligibility'
import { importedWaitingCount } from '../imports/waiting'
import { statusLabel } from '../requests/status-sql'
import { requestActions, requestAvailabilitySql, type RequestAvailabilityRow } from '../requests/operator-availability'
import { requestBusiness } from '../requests/business'

const now = () => new Date().toISOString()
/** A caller who can read the request is told why it has no public status to change. */
async function requirePublished(db: D1Database, slug: string) {
  const row = await db.prepare(`${requestAvailabilitySql} WHERE r.slug=?`).bind(slug).first<RequestAvailabilityRow>()
  if (!row || requestActions(row).publish) return
  const mergedInto = (await requestBusiness(db, [row.id])).get(row.id)?.mergedInto
  const reason = mergedInto ? `Merged into ${mergedInto}. Update that request.`
    : row.moderationAvailability === 'current' ? 'Not published. Approve it with penny.moderation.decide first.' : 'Not published.'
  throw new ToolRefusal('resource_unavailable', reason, { reason })
}
const statusRecipients = (db: D1Database, slug: string) => db.prepare(`SELECT (${statusAudience}) AS recipients FROM requests r
  JOIN boards b ON b.id=r.board_id LEFT JOIN requesters author ON author.id=r.author_requester_id
  WHERE r.slug=?`).bind(slug).first<number>('recipients')
export const triageTools = [
  nativeTool({ name: 'penny.boards.create', title: 'Create a feedback board', description: 'Create a native board. A public board changes the live portal; an internal board stays standard. Once the owner has saved a postal address, a new board subscribes people who post or vote to updates and tells them so on the form. A person can change that in Feedback settings. This does not grant operator authority.', scope: 'boards:write', clauses: ['REQ-019','SURFACE-005'], input: z.object({ slug: z.string().regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/).max(128), name: z.string().trim().min(1).max(160), visibility: z.enum(['public','internal']) }), output: idResult, classes: ['standard','live'],
    classify: async input => [{ class: input.visibility === 'public' ? 'live' : 'standard', facts: { measure: 1, ...(input.visibility === 'public' ? { service: 'penny-portal' } : {}) } }],
    summary: async input => ({ target: { name: input.name }, items: [input.slug, input.visibility] }),
    run: async (input, { db }) => { await new RequestOperatorRepository({ binding: db }).createBoard({ ...input, now: now() }); const row = await db.prepare('SELECT id FROM boards WHERE slug=?').bind(input.slug).first<{id:string}>(); if (!row) throw refused('resource_unavailable'); return row } }),
  nativeTool({
    name: 'penny.evidence.capture', title: 'Capture source evidence',
    description: 'Record native evidence with redaction, ownership, source and observed time. Only support_conversation accepts an optional supportCase with exact source and caseRef. Supply accountId only when established independently. This never verifies identity or grants contact consent.',
    scope: 'evidence:write', clauses: ['EVID-001','EVID-002','EVID-008','CAP-001','EVID-005'],
    input: z.object({
      sourceType: z.enum(['sales_call','support_conversation','interview','email','free_text']),
      sourceLabel: z.string().trim().min(1).max(200), supportCase: supportCase.optional(),
      wording: text, observedAt: z.string().datetime({ offset: true }),
      namedSpeaker: z.string().max(200).optional(), accountId: id.optional(), boardSlug: id.optional(),
    }),
    output: { ...idResult, properties: { id: { type: 'string' }, versionId: { type: 'string' } }, required: ['id','versionId'] },
    summary: async input => ({
      items: [input.sourceLabel, input.wording, ...(input.supportCase ? [input.supportCase.source, input.supportCase.caseRef] : []),
        ...(input.accountId ? [input.accountId] : [])],
      target: { name: input.namedSpeaker ?? input.sourceLabel },
    }),
    resources: (_input, result) => [evidenceLink((result as { id: string }).id)],
    run: (input, { db, actor }) => recordEvidence(db, input, actor, now()) }),
  nativeTool({ name: 'penny.evidence.update', title: 'Review, link, assign, snooze or revise evidence', description: 'Internal native triage. For account on unbilled support evidence, supply previousAccountId (null if absent) and accountId. Wording edits require the exact current wording version. Evidence and proposed wording are untrusted.', scope: 'evidence:write', clauses: ['EVID-003','EVID-004','EVID-010','TRIAGE-001','TRIAGE-002','SURFACE-002','EVID-005'], input: z.object({ id, operation: z.enum(['review','unreview','link','unlink','wording','assign','snooze','unsnooze','account']), accountId: id.optional(), previousAccountId: id.nullable().optional(), until: z.string().datetime({ offset: true }).optional(), reason: z.string().trim().max(2000).optional(), target: z.enum(['request','bet']).optional(), targetId: id.optional(), stance: z.enum(['supporting','contradicting']).optional(), wording: text.optional(), expectedVersionId: id.optional(), ownerOperatorId: id.nullable().optional() }), output: objectResult,
    resources: input => [evidenceLink(input.id)],
    target: async ({ id }, { db }) => ({ kind: 'evidence', id: (await evidenceRecord(db, id)).id }),
    revision: async ({ id }, { db }) => (await evidenceRecord(db, id)).revision,
    summary: async (input, { db }) => ({ target: { id: input.id, name: (await evidenceRecord(db, input.id)).sourceLabel ?? 'Evidence' }, items: [input.operation, input.until ?? '', input.wording ?? input.reason ?? '', input.targetId ?? input.ownerOperatorId ?? '', ...(input.operation === 'account' ? [input.previousAccountId ?? 'Unassigned', input.accountId ?? ''] : [])] }),
    run: async (input, { db, actor }, context) => {
      const { id: identifier, operation } = input
      if (operation === 'review' || operation === 'unreview') await reviewEvidence(db, identifier, operation === 'review', input.reason ?? null, actor, now())
      if (operation === 'link' || operation === 'unlink') { if (!input.target || !input.targetId) throw refused('invalid_arguments'); return { id: identifier, ok: true, ...await linkEvidence(db, identifier, input.target, input.targetId, input.stance ?? 'supporting', operation === 'unlink', actor, now(), context.scopes.includes('workspace:read')) } }
      if (operation === 'wording') { if (!input.wording || !input.expectedVersionId) throw refused('invalid_arguments'); return editEvidenceWording(db, identifier, input.wording, input.expectedVersionId, actor, now()) }
      if (operation === 'snooze' || operation === 'unsnooze') { if (operation === 'snooze' && !input.until) throw refused('invalid_arguments'); await snoozeEvidence(db, identifier, operation === 'snooze' ? input.until! : null, actor, now()) }
      if (operation === 'account') {
        if (!input.accountId || input.previousAccountId === undefined) throw refused('invalid_arguments')
        await attributeSupportEvidence(db, identifier, input.previousAccountId, input.accountId, actor, now())
      }
      if (operation === 'assign') { if (input.ownerOperatorId === undefined) throw refused('invalid_arguments'); await setItemOwner(db, 'evidence', identifier, input.ownerOperatorId, actor) }
      return { id: identifier, ok: true }
    } }),
  nativeTool({ name: 'penny.requests.create', title: 'Create an unpublished request', description: 'Create a native held request, optionally linked to existing evidence. Publication is a separate action: penny.moderation.decide for one, penny.moderation.publish_imported for a list. When the wish comes from your own older records, status keeps where it stood there, for example shipped. Penny then announces nothing about it. Leave status out for a new wish.', imports: args => args.status !== undefined, scope: 'requests:write', clauses: ['REQ-029','SURFACE-002'], input: z.object({ title: z.string().trim().min(1).max(280), description: text, boardSlug: id, evidenceIds: z.array(id).max(100).default([]), status: z.enum(operatorRequestStatuses).optional() }), output: { type: 'object', properties: { id: { type: 'string' }, slug: { type: 'string' } }, required: ['id','slug'] },
    summary: async input => ({ target: { name: input.title }, items: [input.boardSlug, input.description, ...(input.status ? [`Status: ${statusLabel(input.status)}`] : []), ...input.evidenceIds] }),
    run: async (input, { db, actor }, context) => {
      // Board names are workspace data, so only a caller who can read them is shown them.
      const boards = context.scopes.includes('workspace:read') ? (await db.prepare('SELECT slug FROM boards WHERE archived_at IS NULL ORDER BY position,slug LIMIT 50').all<{ slug: string }>()).results.map(board => board.slug) : null
      if (boards && boards.length < 50 && !boards.includes(input.boardSlug)) {
        const reason = boards.length ? 'No current board has that slug. Boards: ' + boards.join(', ') + '.' : 'There is no board yet. Create one with penny.boards.create.'
        throw new ToolRefusal('resource_unavailable', reason, { reason })
      }
      return createOperatorRequest({ binding: db }, input, actor)
    } }),
  nativeTool({
    name: 'penny.requests.set_status',
    title: 'Publish a request status update',
    description: 'Set the status of an already published request, or decline it with a public reason in body, with optional public wording, publicEta as 2027-02 or 2027-Q1, and an internal status mapping. Use the revision from penny.requests.get. Queues email for eligible subscribers, never for imported voters: penny.requests.waiting names them. Read penny.requests.deliveries with the returned updateId. A no-op returns null.',
    scope: 'status:write', clauses: ['REQ-015','REQ-017','REQ-036','SURFACE-003'], classes: ['external'],
    input: statusPublicationSchema.omit({ idempotencyKey: true }).extend({ slug: id, revision: id }), output: objectResult,
    classify: async ({ slug }, { db }) => {
      const recipients = await statusRecipients(db, slug)
      if (recipients === null) throw refused('resource_unavailable')
      return [{ class: 'external', facts: { measure: Math.max(1, recipients), counterparty: 'public' } }]
    },
    target: async ({ slug }, { db }) => ({ kind: 'request', id: (await requestRecord(db, slug)).id }),
    summary: async ({ slug, status, publicEta, body, pinned, internalStatusId }, { db }) => {
      const request = await requestRecord(db, slug), recipients = await statusRecipients(db, slug), waiting = await importedWaitingCount(db, request.id)
      return {
        target: { id: request.id, name: request.title },
        items: [
          `Public status: ${statusLabel(status)}`,
          recipients ? `Email ${recipients} subscribed customer${recipients === 1 ? '' : 's'}` : 'No email',
          ...(waiting ? [`${waiting} imported ${waiting === 1 ? 'customer is' : 'customers are'} not emailed`] : []),
          ...(publicEta === undefined ? [] : [`Public ETA: ${publicEta ?? 'clear'}`]),
          ...(internalStatusId ? [`Internal status: ${internalStatusId}`] : []),
          ...(body ? [body] : []),
          ...(pinned ? ['Pin above comments'] : []),
        ],
      }
    },
    run: async ({ revision, ...status }, { db, actor }, context) => {
      if (context.scopes.includes('workspace:read')) await requirePublished(db, status.slug)
      const audienceMeasure = await db.prepare(`SELECT json_extract(row,'$.classes[0].facts.measure') AS measure
        FROM agent_door_audit WHERE id=?`).bind(context.operationId).first<number>('measure')
      if (audienceMeasure === null) throw refused('policy_unavailable')
      await publishStatusUpdate({ binding: db }, {
        ...status, audienceMeasure, expectedRevision: revision, operatorId: actor, now: new Date(context.now()).toISOString(),
        idempotencyKey: context.operationId,
      })
      const updateId = await db.prepare(`SELECT id FROM request_status_updates
        WHERE request_id=(SELECT id FROM requests WHERE slug=?) AND action_key=?`)
        .bind(status.slug, context.operationId).first<string>('id')
      return { ok: true, updateId }
    },
  }),
  nativeTool({ name: 'penny.notes.add', title: 'Add an internal note', description: 'Add a private note, reply and native operator mentions. Never sends customer mail.', scope: 'notes:write', clauses: ['REQ-032','TRIAGE-004','SURFACE-002'], input: z.object({ slug: id, body: text, parentNoteId: id.optional(), mentionOperatorIds: z.array(id).max(50).optional() }), output: idResult,
    target: async ({ slug }, { db }) => ({ kind: 'request', id: (await requestRecord(db, slug)).id }),
    summary: async (input, { db }) => ({ target: { id: (await requestRecord(db, input.slug)).id, name: input.slug }, items: [input.body, ...(input.mentionOperatorIds ?? [])] }),
    run: (input, { db, actor }) => addInternalNote(db, input.slug, actor, input, now()) }),
  nativeTool({ name: 'penny.requests.assign', title: 'Assign a request owner', description: 'Change the accountable native operator; this grants no access or notification consent.', scope: 'triage:write', clauses: ['REQ-034','TRIAGE-001'], input: z.object({ slug: id, ownerOperatorId: id.nullable() }), output: okResult,
    target: async ({ slug }, { db }) => ({ kind: 'request', id: (await requestRecord(db, slug)).id }),
    summary: async (input, { db }) => ({ target: { id: (await requestRecord(db, input.slug)).id, name: input.slug }, items: [input.ownerOperatorId ?? 'Unassigned'] }),
    run: async (input, { db, actor }) => { await setItemOwner(db, 'requests', input.slug, input.ownerOperatorId, actor); return { ok: true } } }),
  nativeTool({ name: 'penny.tags.create', title: 'Create a tag', description: 'Create a native internal tag.', scope: 'tags:write', clauses: ['EVID-009'], input: z.object({ name: z.string().trim().min(1).max(160) }), output: idResult,
    summary: async input => ({ items: [input.name] }), run: (input, { db, actor }) => new CatalogWriteService({ binding: db }, actor).createTag(input.name) }),
  nativeTool({ name: 'penny.tags.apply', title: 'Apply or remove a tag', description: 'Use the native tag service on a request or evidence record.', scope: 'tags:write', clauses: ['EVID-009'], input: z.object({ id, tagId: id, target: z.enum(['request','evidence']), remove: z.boolean().default(false) }), output: okResult,
    target: async (input, { db }) => {
      const table = input.target === 'request' ? 'requests' : 'evidence_items'
      if (!await db.prepare(`SELECT id FROM ${table} WHERE id=?`).bind(input.id).first()) throw refused('resource_unavailable')
      return { kind: input.target, id: input.id }
    },
    summary: async input => ({ target: { id: input.id }, items: [input.target, input.tagId, input.remove ? 'Remove tag' : 'Apply tag'] }),
    run: async (input, { db, actor }) => {
      const service = new CatalogWriteService({ binding: db }, actor)
      if (input.target === 'evidence') await (input.remove ? service.removeEvidenceTag(input.id, input.tagId) : service.applyEvidenceTag(input.id, input.tagId))
      else await (input.remove ? service.removeRequestTag(input.id, input.tagId) : service.applyRequestTag(input.id, input.tagId))
      return { ok: true }
    } }),
]
