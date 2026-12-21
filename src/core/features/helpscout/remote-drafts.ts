import { z } from 'zod'
import type { PennyRuntime } from '@/core/app/runtime'
import { createUlid } from '@/core/shared/ulid'
import { NativeError } from '../auth/native-tokens'
import { publicationFlags } from '../ai/drafts'
import { provider, readConnection, sourceId, type Connection } from './configuration'
import { readSource } from './source'
import { replyTarget } from './reply-targets'
import { escapeText, fitsReply } from './reply-wording'

type Target = Awaited<ReturnType<typeof replyTarget>>
type Check = () => Promise<void>
type Edit = {
  slug: string; evidenceId: string; revision: string; operation: 'prepare' | 'revise' | 'verify'
  body?: string; threadId?: number; include?: number[]
}

const profile = z.object({
  id: sourceId, organizationId: sourceId,
  _embedded: z.object({ emails: z.array(z.object({ value: z.email() })).max(50).optional() }).optional(),
})
const threads = z.object({
  _embedded: z.object({ threads: z.array(z.object({ id: sourceId }).passthrough()).max(100) }),
  page: z.object({ totalPages: z.number().int().min(0).max(100) }),
})
const message = z.object({
  type: z.literal('message'), state: z.literal('draft'), scheduled: z.null().optional(),
  createdBy: z.object({ type: z.literal('user'), id: sourceId }),
  customer: z.object({ id: sourceId }), body: z.string(),
  to: z.array(z.email()).max(1).optional(), cc: z.array(z.string()).max(0).optional(), bcc: z.array(z.string()).max(0).optional(),
})

// List Threads is conversation-scoped. Never chase Location, pick the newest
// message, accept a published copy or return a different author's draft.
async function matchingDraft(runtime: PennyRuntime, c: Connection, row: Target['row'], id: number, text: string, email: string, check: Check) {
  let pages = 1
  for (let page = 1; page <= pages; page++) {
    const path = `/conversations/${row.conversationId}/threads` + (page === 1 ? '' : '?page=' + page)
    const response = await provider(runtime, c, path, 'GET', '', check)
    if (response.status !== 200) throw new NativeError('helpscout_readback_unavailable', 503)
    const data = threads.parse(JSON.parse(response.body))
    const thread = data._embedded.threads.find(t => t.id === id)
    if (thread) {
      const parsed = message.safeParse(thread)
      return parsed.success && parsed.data.createdBy.id === c.sidebar_user_id &&
        parsed.data.customer.id === row.customerId &&
        (!parsed.data.to?.length || parsed.data.to[0].toLowerCase() === email) && parsed.data.body === escapeText(text)
    }
    pages = data.page.totalPages
  }
  return false
}

async function currentCustomer(runtime: PennyRuntime, db: D1Database, c: Connection, row: Target['row'], check: Check) {
  const source = await readSource(runtime, c, row.conversationId, row.triggerKind === 'tag', check)
  if (!source || source.threadState !== 'published' || source.hash !== row.sourceHash || source.source.primaryCustomer.id !== row.customerId ||
      source.threadCustomer !== row.customerId || source.createdBy?.type !== 'customer' || source.createdBy.id !== row.customerId ||
      source.source.status !== 'active' || source.source.state !== 'published') return false
  const response = await provider(runtime, c, `/customers/${row.customerId}`, 'GET', '', check)
  if (response.status !== 200) return false
  const customer = profile.safeParse(JSON.parse(response.body))
  if (!customer.success || customer.data.id !== row.customerId) return false
  const emails = customer.data._embedded?.emails?.map(entry => entry.value.toLowerCase()) ?? []
  const email = source.source.primaryCustomer.email?.toLowerCase() ?? emails[0]
  if (!email || !emails.includes(email)) return false
  return await db.prepare(`SELECT 1 FROM penny_helpscout_companies m
    WHERE m.connection_id=? AND m.organization_id=? AND m.account_id=?
    AND EXISTS(SELECT 1 FROM requester_addresses WHERE requester_id=? AND lower(email)=?)`)
    .bind(c.id, customer.data.organizationId, row.accountId, row.requesterId, email).first() ? email : false
}

// Claim the existing sidebar slot (or create it already held) before the first
// possible effect. Crash, timeout or lost authority all leave a durable hold.
async function claim(db: D1Database, target: Target, actor: string, body: string) {
  const { row, stamp } = target
  const now = new Date().toISOString()
  const id = row.replyId ?? createUlid()
  const result = row.replyId
    ? await db.prepare(`UPDATE penny_helpscout_replies SET state='held',remote_state='unknown',
        draft_revision=draft_revision+1,draft_source=?,body=?,actor_id=?,updated_at=?
        WHERE id=? AND state=? AND remote_state=? AND draft_revision=? AND body=? RETURNING id`)
      .bind(stamp, body, actor, now, id, row.state, row.remote, row.draftRevision, row.storedBody).all()
    : await db.prepare(`INSERT INTO penny_helpscout_replies
        (id,evidence_id,request_id,status_id,body,state,actor_id,created_at,updated_at,remote_state,draft_revision,draft_source)
        VALUES(?,?,?,?,?,'held',?,?,?,'unknown',1,?) ON CONFLICT DO NOTHING RETURNING id`)
      .bind(id, row.evidenceId, row.id, row.statusId, body, actor, now, now, stamp).all()
  if (!result.results.length) throw new NativeError('revision_conflict', 409)
  return id
}

// Approval display and execution both reconstruct the preview from current
// public records. No caller-supplied prose can stand in for a prepare preview.
export async function draftTarget(runtime: PennyRuntime, db: D1Database, sponsor: string, input: Edit) {
  const target = await replyTarget(runtime, db, sponsor, input.slug, input.evidenceId, input.include)
  const { row, item } = target
  if (item.revision !== input.revision) throw new NativeError('revision_conflict', 409)
  const create = input.operation === 'prepare', verify = input.operation === 'verify'
  if ((!create && input.include) || (input.body !== undefined && !fitsReply(input.body)) ||
      (verify && input.body !== undefined) || (!verify && !input.body && !item.handoff))
    throw new NativeError('invalid_arguments', 400)
  if (create && (input.body ?? null) !== item.suggested) throw new NativeError('revision_conflict', 409)
  if (input.body && (await publicationFlags(db, input.body)).length) throw new NativeError('helpscout_reply_private', 422)
  if (!item.handoff && (create ? (input.threadId !== undefined || row.threadId || row.draftRevision) :
      (!row.threadId || input.threadId !== row.threadId || row.remote !== 'verified')))
    throw new NativeError('revision_conflict', 409)
  return target
}

export async function remoteDraft(runtime: PennyRuntime, db: D1Database, actor: string, sponsor: string, input: Edit) {
  const target = await draftTarget(runtime, db, sponsor, input)
  const { row, item, stamp, binding } = target
  const handoff = (reason: string) => ({ outcome: 'handoff', destination: item.destination, reason })
  if (item.handoff) return handoff(item.handoff)
  const c = await readConnection(db)
  if (!c || c.id !== row.connectionId || c.revision !== row.connectionRevision) throw new NativeError('revision_conflict', 409)
  const create = input.operation === 'prepare', verify = input.operation === 'verify'
  const body = verify ? row.storedBody! : input.body!
  const privacy = async () => {
    if ((await publicationFlags(db, body)).length) throw new NativeError('helpscout_reply_private', 422)
  }
  await privacy()
  const read = (include?: number[]) => replyTarget(runtime, db, sponsor, row.slug, row.evidenceId, include)
  let claimed: string | null = null, threadId = row.threadId
  const revision = (row.draftRevision ?? 0) + (verify ? 0 : 1)
  const check = async () => {
    const fresh = await read(input.include)
    if (fresh.binding !== binding || fresh.unsafe || (claimed
      ? fresh.row.replyId !== claimed || fresh.row.state !== 'held' || fresh.row.draftSource !== stamp ||
        fresh.row.remote !== 'unknown' || fresh.row.threadId !== threadId || fresh.row.draftRevision !== revision || fresh.row.storedBody !== body
      : fresh.item.revision !== item.revision || fresh.item.handoff)) throw new NativeError('revision_conflict', 409)
  }
  const unknown = () => ({ outcome: 'unknown', destination: item.destination, threadId,
    reason: 'Inspect the exact draft in Help Scout before any further work. No automatic retry.' })
  try {
    const email = await currentCustomer(runtime, db, c, row, check)
    if (!email) return handoff('Check the original active conversation, excerpt, customer and organization in Help Scout.')
    if (create) {
      const value = { customer: { id: row.customerId }, text: escapeText(body), user: c.sidebar_user_id, draft: true }
      const response = await provider(runtime, c, `/conversations/${row.conversationId}/reply`, 'POST', JSON.stringify(value), async method => {
        await privacy()
        await check()
        if (method !== 'oauth') {
          claimed = await claim(db, target, actor, body)
          await check()
        }
      })
      if ([400, 403, 404, 409, 412, 422, 429].includes(response.status)) {
        await db.prepare("UPDATE penny_helpscout_replies SET remote_state='refused' WHERE id=? AND remote_state='unknown' AND draft_revision=?")
          .bind(claimed, revision).run()
        return handoff('Help Scout refused this draft operation (HTTP ' + response.status + '). Check thread permissions and reconcile in Help Scout.')
      }
      const resource = new Headers(response.headers).get('Resource-ID')
      if (response.status !== 201 || !resource || !/^[1-9][0-9]*$/.test(resource) || !Number.isSafeInteger(Number(resource))) return unknown()
      threadId = Number(resource)
      await db.prepare("UPDATE penny_helpscout_replies SET remote_thread_id=? WHERE id=? AND remote_state='unknown' AND draft_revision=?")
        .bind(threadId, claimed, revision).run()
      if (await currentCustomer(runtime, db, c, row, check) !== email) return unknown()
    }
    // Help Scout has no conditional draft-only update. Reconcile an edit made
    // in Help Scout by reading it, never by replacing a possibly newer thread.
    if (!await matchingDraft(runtime, c, row, threadId!, body, email, check)) {
      if (create) return unknown()
      return handoff('Review the exact unscheduled draft, author, customer and wording in Help Scout. Make any edits there, then use revise with the exact saved text. Penny did not change the thread.')
    }
    await privacy()
    await check()
    if (create) {
      const result = await db.prepare(`UPDATE penny_helpscout_replies SET remote_state='verified',updated_at=?
        WHERE id=? AND remote_state='unknown' AND remote_thread_id=? AND draft_revision=? AND body=? RETURNING id`)
        .bind(new Date().toISOString(), claimed, threadId, revision, body).all()
      if (!result.results.length) return unknown()
    } else if (!verify) {
      const result = await db.prepare(`UPDATE penny_helpscout_replies SET body=?,actor_id=?,updated_at=?,draft_revision=draft_revision+1
        WHERE id=? AND state='held' AND remote_state='verified' AND remote_thread_id=? AND draft_revision=? AND body=? AND draft_source=? RETURNING id`)
        .bind(body, actor, new Date().toISOString(), row.replyId, threadId, row.draftRevision, row.storedBody, stamp).all()
      if (!result.results.length) throw new NativeError('revision_conflict', 409)
    }
    const latest = await read()
    if (latest.binding !== binding || latest.row.threadId !== threadId || latest.row.draftRevision !== revision ||
        latest.row.remote !== 'verified' || latest.row.storedBody !== body || latest.item.handoff) throw new NativeError('revision_conflict', 409)
    return { outcome: 'verified', id: latest.row.replyId, destination: item.destination, threadId, body,
      draftRevision: revision, revision: latest.item.revision }
  } catch (error) {
    if (claimed) return unknown()
    if (error instanceof NativeError && !error.code.startsWith('helpscout_')) throw error
    return handoff('Unable to verify the source or draft. Check Help Scout access and transport before continuing.')
  }
}
