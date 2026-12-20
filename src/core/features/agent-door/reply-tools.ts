import { z } from 'zod'
import type { PennyRuntime } from '@/core/app/runtime'
import { ToolRefusal } from '../../../../base/modules/agent-door/index.ts'
import { guardedDatabase } from '../integrations/guarded-database'
import { sourceId } from '../helpscout/configuration'
import { replyTarget, replyTargets } from '../helpscout/reply-targets'
import { remoteDraft } from '../helpscout/remote-drafts'
import { id, nativeTool } from './definition'

const clauses = ['NOTIFY-007', 'CAP-006', 'EVID-006']
const string = { type: 'string' }
const optionalString = { type: ['string', 'null'] }
const destination = {
  type: ['object', 'null'], properties: {
    provider: { const: 'helpscout' }, mailboxId: { type: 'integer' }, conversationId: { type: 'integer' },
    connectionId: string, sourceState: string, url: string,
  },
}
const entry = {
  evidenceId: string, accountId: optionalString, revision: string, handoff: optionalString, suggested: optionalString,
  supportCase: { type: ['object', 'null'], properties: { source: string, caseRef: string } },
  request: { type: 'object', properties: {
    id: string, slug: string, status: string, statusId: string, title: optionalString, wording: optionalString, url: string,
  } },
  destination,
  lastReceipt: { type: ['object', 'null'], properties: {
    threadId: { type: ['integer', 'null'] }, state: string, revision: { type: 'integer' },
  } },
}

export function replyTools(runtime: PennyRuntime) {
  return [
    nativeTool({
      name: 'penny.replies.list', title: 'Find original support threads for a public request',
      description: 'Requires evidence:read and workspace:read. List current support evidence, case and account IDs, approved wording, Help Scout connection and last draft receipt. Use next as after. Follow handoff if blocked. Only penny.replies.draft verify checks the current remote draft. No consent or payment is inferred.',
      scope: 'evidence:read', additionalScopes: ['workspace:read'], readOnly: true, clauses,
      input: z.strictObject({ slug: id, after: id.optional() }),
      output: { type: 'object', properties: {
        items: { type: 'array', items: { type: 'object', properties: entry, required: Object.keys(entry) } },
        next: { type: ['string', 'null'] },
      }, required: ['items', 'next'] },
      run: (input, { db }, ctx) => replyTargets(runtime, db, ctx.person.id, input.slug, input.after),
    }),
    nativeTool({
      name: 'penny.replies.draft', title: 'Prepare or check an unsent Help Scout reply',
      description: 'Requires drafts:write, evidence:read, workspace:read and the connection owner as sponsor. From penny.replies.list pass slug, evidenceId and revision. Prepare with suggested as body. Edit in Help Scout, then use revise with threadId and exact saved body to refresh the receipt. Penny never edits remote text. Verify with threadId only. Use a new key for a fresh readback. Inspect unknown outcomes in Help Scout. Never sends.',
      scope: 'drafts:write', additionalScopes: ['evidence:read', 'workspace:read'], clauses, classes: ['external'],
      classify: async () => [{ class: 'external', facts: { measure: 1, counterparty: 'known' } }],
      input: z.strictObject({ slug: id, evidenceId: id, revision: id, operation: z.enum(['prepare', 'revise', 'verify']),
        threadId: sourceId.optional(), body: z.string().min(1).max(4000).regex(/\S/).optional() }),
      output: { type: 'object', properties: { destination, outcome: { enum: ['verified', 'handoff', 'unknown'] },
        threadId: { type: ['integer', 'null'] }, body: { type: 'string' }, revision: { type: 'string' },
        draftRevision: { type: 'integer' }, reason: { type: 'string' } }, required: ['outcome', 'destination'] },
      summary: async (input, { db }, ctx) => {
        const { item } = await replyTarget(runtime, db, ctx.person.id, input.slug, input.evidenceId)
        if (item.revision !== input.revision) throw new ToolRefusal('revision_conflict')
        return { target: { id: item.evidenceId, name: item.request.slug },
          items: ['Help Scout unsent draft', input.operation, item.destination?.url ?? 'No connected conversation',
            item.request.status, ...(item.accountId ? [item.accountId] : []), ...(item.handoff ? [item.handoff] : []),
            ...(input.threadId ? [String(input.threadId)] : []), ...(input.body ? [input.body] : []), input.revision] }
      },
      run: async (input, native, ctx) => {
        // Combine the door's native transaction guard with durable Business
        // Stop and policy expiry, including after every remote round trip.
        if (!ctx.consent || ctx.door !== 'mcp') throw new ToolRefusal('insufficient_scope')
        const db = guardedDatabase(native.db, {
          sql: `EXISTS(SELECT 1 FROM bs_settings WHERE singleton=1 AND stopped=0)
            AND EXISTS(SELECT 1 FROM agent_door_state WHERE id=1 AND json_extract(envelope,'$.exp')>unixepoch())`,
          params: [],
        })
        const target = await replyTarget(runtime, db, ctx.person.id, input.slug, input.evidenceId)
        if (target.item.revision !== input.revision) throw new ToolRefusal('revision_conflict')
        return remoteDraft(runtime, db, native.actor, ctx.person.id, target, input)
      },
    }),
  ]
}
