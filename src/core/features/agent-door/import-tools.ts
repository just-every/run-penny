import { z } from 'zod'
import { ToolRefusal } from '../../../../base/modules/agent-door/index.ts'
import { id, nativeTool, objectResult } from './definition'
import { requestRecord } from './read-tools'
import { importedWaiting, waitingPage } from '../imports/waiting'
import { countPublicComments, publishImported } from '../imports/publish'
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
    description: 'Put up to 50 imported requests back on the public boards they came from, with their imported title, wording and status, shown as Requester. Set names=true only if the old service showed customers who wrote what; authors then keep their imported names. Set comments=true to bring back the comments that were public there, under their own dates, also on imported requests already published: up to 100 a call, with what is left in comments.stillHeld. Staff-only and private comments are never published, nor comments on a request someone here follows, because that would email them. Sends no mail. List requests with penny.search moderation=awaiting_review. A request that changed after the import, is private, merged, already decided or would email customers of a request joined to it is not published and is returned in held with the reason.',
    scope: 'moderation:write', clauses: ['IMP-002', 'REQ-005', 'SURFACE-003'], classes: ['external'],
    input: z.object({ slugs, names: z.boolean().default(false), comments: z.boolean().default(false) }), output: objectResult,
    classify: async ({ slugs, comments }, { db }) => [{ class: 'external', facts: { measure: new Set(slugs).size + (comments ? await countPublicComments(db, [...new Set(slugs)]) : 0), counterparty: 'public' } }],
    summary: async ({ slugs, names, comments }, { db }) => {
      const named = [...new Set(slugs)], found = await heldTitles(db, named)
      if (!found.length) throw new ToolRefusal('resource_unavailable')
      const count = comments ? await countPublicComments(db, named) : 0
      return { target: { name: `${found.length} imported request${found.length === 1 ? '' : 's'}` },
        items: [`Publish ${names ? 'under their authors’ imported names' : 'as Requester'} with the imported wording. No email`,
          ...(comments ? [`${count} comment${count === 1 ? '' : 's'} that ${count === 1 ? 'was' : 'were'} public in the old service. Staff-only and private comments stay private`] : []),
          ...found.map(item => `${item.title} · ${item.board}`)] }
    },
    run: async ({ slugs, names, comments }, { db, actor }) => publishImported(db, actor, [...new Set(slugs)], { names, comments }),
  }),
]
