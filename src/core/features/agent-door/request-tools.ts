import { lastSafePage } from '../workspace/list-query'
import { z } from 'zod'
import { ToolRefusal } from '../../../../base/modules/agent-door/index.ts'
import { id, nativeTool, objectResult } from './definition'
import { moderateNativeRequest } from '../requests/native-moderation'
import { statusDeliveries } from '../notifications/status-deliveries'

async function subject(db: D1Database, slug: string) {
  const request = await db.prepare(`SELECT r.id, b.slug AS boardSlug, r.updated_at AS revision
    FROM requests r JOIN boards b ON b.id=r.board_id
    WHERE r.slug=? AND b.visibility='public' AND b.archived_at IS NULL`)
    .bind(slug).first<{id:string; boardSlug:string; revision:string}>()
  if (!request) throw new ToolRefusal('resource_unavailable')
  return request
}

export const requestTools = [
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
