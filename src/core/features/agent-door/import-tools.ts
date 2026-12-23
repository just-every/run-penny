import { z } from 'zod'
import { ToolRefusal } from '../../../../base/modules/agent-door/index.ts'
import { refused } from '../../../../base/modules/agent-door/answers.ts'
import { id, nativeTool, objectResult } from './definition'
import { requestRecord } from './read-tools'
import { importedWaiting, waitingPage } from '../imports/waiting'
import { importedCandidates, importedComments, publishImported, type ImportedCandidate } from '../imports/publish'
import { statusLabel } from '../requests/status-sql'
import { lastSafePage } from '../workspace/list-query'

const slugs = z.array(id).min(1).max(50)
/** Everything about one request that becomes public, in full. */
const publicLine = (item: ImportedCandidate) => `${[item.title, item.boardName, item.label ?? statusLabel(item.status), ...(item.eta ? [`Public ETA: ${item.eta}`] : []), ...(item.shown === 'Requester' ? [] : [`by ${item.shown}`])].join(' · ')}. ${item.description}`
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
    description: 'Publish up to 50 requests on their public boards in one action: imported ones, and ones your team wrote with penny.requests.create. Each keeps its title, wording and status and is shown as Requester. Set names=true only if the old service showed customers who wrote what: authors then keep their imported names. Set comments=true to bring back the comments that were public there, under their own dates, also on imported requests that are public already: up to 100 a call, with what is left in comments.stillHeld. Staff-only and private comments are never published, nor comments on a request someone here follows, because that would email them. Sends no mail. The wording becomes public exactly as written, so keep customer names out of what you wrote yourself. List requests with penny.search moderation=awaiting_review. A request a customer wrote here, or one that changed after it was brought in, is private, merged, already decided or would email customers of a request joined to it, is not published and is returned in held with the reason.',
    scope: 'moderation:write', clauses: ['IMP-002', 'REQ-005', 'REQ-029', 'SURFACE-003'], classes: ['external'],
    input: z.object({ slugs, names: z.boolean().default(false), comments: z.boolean().default(false) }), output: objectResult,
    classify: async ({ slugs, comments }, { db }) => [{ class: 'external', facts: { measure: new Set(slugs).size + (comments ? (await importedComments(db, await importedCandidates(db, [...new Set(slugs)]))).rows.length : 0), counterparty: 'public' } }],
    summary: async ({ slugs, names, comments }, { db }) => {
      const named = await importedCandidates(db, [...new Set(slugs)], names), found = named.filter(item => item.id)
      if (!found.length) throw refused('resource_unavailable')
      const ready = named.filter(item => !item.reason), left = named.filter(item => item.reason)
      const remarks = comments ? await importedComments(db, named, names) : { rows: [], left: 0 }
      const lines = [...ready.map(publicLine), ...remarks.rows.map(row => `Comment by ${row.shown} on ${row.title}. ${row.body}`)], reason = 'This is more wording than one approval can show. Publish fewer requests at a time.'
      if (lines.reduce((sum, line) => sum + line.length, 0) > approvalText) throw new ToolRefusal('invalid_arguments', reason, { field: 'slugs', reason })
      return { target: { name: [`${ready.length} request${ready.length === 1 ? '' : 's'}`, ...(comments ? [`${remarks.rows.length} comment${remarks.rows.length === 1 ? '' : 's'}`] : [])].join(' and ') },
        items: [lines.length ? `Publish ${names ? 'under their authors’ imported names' : 'as Requester'} with the wording they have now. No email` : 'Publishes nothing', ...lines,
          ...left.map(item => `Not published: ${item.id ? item.title : item.slug}. ${item.reason}`),
          ...(remarks.left ? [`${remarks.left} more imported comment${remarks.left === 1 ? ' stays' : 's stay'} hidden for now`] : [])] }
    },
    run: async ({ slugs, names, comments }, { db, actor }) => publishImported(db, actor, [...new Set(slugs)], { names, comments }),
  }),
]
