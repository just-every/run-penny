import { z } from 'zod'
import { ToolRefusal } from '../../../../base/modules/agent-door/index.ts'
import { id, nativeTool, objectResult } from './definition'
import { requestRecord } from './read-tools'
import { importedWaiting, waitingPage } from '../imports/waiting'
import { importedCandidates, publishImported } from '../imports/publish'
import { statusLabel } from '../requests/status-sql'
import { lastSafePage } from '../workspace/list-query'

const slugs = z.array(id).min(1).max(50)
type Candidate = Awaited<ReturnType<typeof importedCandidates>>[number]
/** Everything about one request that becomes public, in full. */
const publicLine = (item: Candidate) => `${[item.title, item.boardName, item.label ?? statusLabel(item.status), ...(item.eta ? [`Public ETA: ${item.eta}`] : [])].join(' · ')}. ${item.description}`
/** The wording one approval can hold and a person can still read. */
const approvalText = 400_000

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
    title: 'Publish a list of requests you brought in',
    description: 'Publish up to 50 requests on their public boards in one action: imported ones, and ones your team wrote with penny.requests.create. Each keeps its title, wording and status and is shown as Requester. Sends no mail. The wording becomes public exactly as written, so keep customer names out of it. List them with penny.search moderation=awaiting_review. A request a customer wrote here, or one that changed after it was brought in, is private, merged, already decided or would email customers of a request joined to it, is not published and is returned in held with the reason.',
    scope: 'moderation:write', clauses: ['IMP-002', 'REQ-005', 'REQ-029', 'SURFACE-003'], classes: ['external'],
    input: z.object({ slugs }), output: objectResult,
    classify: async ({ slugs }) => [{ class: 'external', facts: { measure: new Set(slugs).size, counterparty: 'public' } }],
    summary: async ({ slugs }, { db }) => {
      const named = await importedCandidates(db, [...new Set(slugs)]), found = named.filter(item => item.id)
      if (!found.length) throw new ToolRefusal('resource_unavailable')
      const ready = named.filter(item => !item.reason), left = named.filter(item => item.reason)
      const lines = ready.map(publicLine), reason = 'This is more wording than one approval can show. Publish fewer requests at a time.'
      if (lines.reduce((sum, line) => sum + line.length, 0) > approvalText) throw new ToolRefusal('invalid_arguments', reason, { field: 'slugs', reason })
      return { target: { name: `${ready.length} request${ready.length === 1 ? '' : 's'}` },
        items: [ready.length ? 'Publish as Requester with the wording they have now. No email' : 'Publishes nothing', ...lines,
          ...left.map(item => `Not published: ${item.id ? item.title : item.slug}. ${item.reason}`)] }
    },
    run: async ({ slugs }, { db, actor }) => publishImported(db, actor, [...new Set(slugs)]),
  }),
]
