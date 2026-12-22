import { z } from 'zod'
import { ToolRefusal } from '../../../../base/modules/agent-door/index.ts'
import { id, nativeTool, objectResult } from './definition'
import { requestRecord } from './read-tools'
import { importedWaiting, waitingPage } from '../imports/waiting'
import { publishImported } from '../imports/publish'
import { lastSafePage } from '../workspace/list-query'

const slugs = z.array(id).min(1).max(50)
const heldTitles = async (db: D1Database, names: string[]) => (await db.prepare(`SELECT r.title,r.slug,b.name AS board FROM json_each(?) named
  JOIN requests r ON r.slug=named.value JOIN boards b ON b.id=r.board_id ORDER BY named.key`).bind(JSON.stringify(names)).all<{ title: string; slug: string; board: string }>()).results

export const importTools = [
  nativeTool({
    name: 'penny.requests.waiting',
    title: 'List imported customers still waiting to hear',
    description: 'Imported voters and authors of a request that Penny cannot email, with the ID each has in the old product. Returns the latest Penny update, or null when none was published here, any notes that already report it, and the addresses Penny did email. Tell only people your company may still contact, from its own channel, then record it with penny.notes.add and the updateId. Penny does not know what the old product told them.',
    scope: 'workspace:read', readOnly: true, clauses: ['NOTIFY-005', 'IMP-001', 'SURFACE-002'],
    input: z.object({ slug: id, page: z.number().int().min(1).max(lastSafePage(waitingPage)).default(1) }), output: objectResult,
    target: async ({ slug }, { db }) => ({ kind: 'request', id: (await requestRecord(db, slug)).id }),
    run: async ({ slug, page }, { db }) => importedWaiting(db, (await requestRecord(db, slug)).id, page),
  }),
  nativeTool({
    name: 'penny.moderation.publish_imported',
    title: 'Publish imported requests as they stood',
    description: 'Put up to 50 imported requests back on the public boards they came from, with their imported title, wording and status, shown as Requester. Sends no mail. List them with penny.search moderation=awaiting_review. A request that changed after the import, is private, merged, already decided or would email customers of a request joined to it is not published and is returned in held with the reason.',
    scope: 'moderation:write', clauses: ['IMP-002', 'REQ-005', 'SURFACE-003'], classes: ['external'],
    input: z.object({ slugs }), output: objectResult,
    classify: async ({ slugs }) => [{ class: 'external', facts: { measure: new Set(slugs).size, counterparty: 'public' } }],
    summary: async ({ slugs }, { db }) => {
      const found = await heldTitles(db, [...new Set(slugs)])
      if (!found.length) throw new ToolRefusal('resource_unavailable')
      return { target: { name: `${found.length} imported request${found.length === 1 ? '' : 's'}` },
        items: ['Publish as Requester with the imported wording. No email', ...found.map(item => `${item.title} · ${item.board}`)] }
    },
    run: async ({ slugs }, { db, actor }) => publishImported(db, actor, [...new Set(slugs)]),
  }),
]
