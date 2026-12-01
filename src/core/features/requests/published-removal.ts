import { z } from 'zod'
import type { Hono } from 'hono'
import type { OperatorMutationEnvironment } from '@/core/app/operator-mutations'
import { parseMutationBody } from '@/core/app/operator-mutations'
import { integrationOperator } from '../integrations/destinations'
import { audit } from '../decisions/write-support'
import { publicationGuard } from '../releases/publication-policy'
import { NativeError } from '../auth/native-tokens'
import { createRequestId } from './lifecycle-ids'
import { purgeRequestContent } from './published-removal-purge'

const slugSchema = z.string().regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/u).max(128)
const removalSchema = z.object({ reason: z.string().trim().min(1).max(2_000) }).strict()
const deleteSchema = z.object({ confirm: z.literal(true) }).strict()
const emptySchema = z.object({}).strict()

export function canPermanentlyDeleteRequest(role: string): boolean {
  return role === 'owner' || role === 'admin'
}

export function registerPublishedRemovalRoutes(app: Hono<OperatorMutationEnvironment>) {
  for (const action of ['remove', 'restore', 'delete'] as const) {
    app.post(`/api/operator/requests/:slug/${action}`, async context => {
      const { db, actor, session } = await integrationOperator(context.get('runtime'), context.req.raw)
      if (action === 'delete' && !canPermanentlyDeleteRequest(session.operator.role)) throw new NativeError('forbidden', 403)
      const slug = slugSchema.safeParse(context.req.param('slug'))
      const removal = action === 'remove' ? await parseMutationBody(context, removalSchema) : null
      const input = action === 'remove' ? removal : await parseMutationBody(context, action === 'delete' ? deleteSchema : emptySchema)
      if (!slug.success || !input) throw new NativeError('validation_failed', 400)
      const reason = removal?.reason ?? null
      await changePublication(db, actor.id, slug.data, action, reason)
      return context.json({ ok: true })
    })
  }
}

async function changePublication(db: D1Database, actor: string, slug: string, action: 'remove' | 'restore' | 'delete', reason: string | null) {
  const now = new Date().toISOString()
  const state = action === 'remove'
    ? "published_at IS NOT NULL AND public_state NOT IN ('unpublished','withdrawn') AND removed_publication_at IS NULL"
    : 'published_at IS NULL AND removed_publication_at IS NOT NULL'
  const eligible = `slug=? AND moderation_state='approved' AND withdrawn_at IS NULL
    AND merged_into_request_id IS NULL AND permanently_deleted_at IS NULL AND ${state}`
  const request = await db.prepare(`SELECT id FROM requests WHERE ${eligible}`).bind(slug).first<{ id: string }>()
  if (!request) throw new NativeError('request_publication_conflict', 409, 'This request is no longer in the required publication state.')
  const { id } = request
  const claim = createRequestId()
  const change = action === 'remove'
    ? [db.prepare('UPDATE requests SET removed_publication_at=published_at,published_at=NULL,removal_reason=?,updated_at=? WHERE id=?').bind(reason, now, id)]
    : action === 'restore'
      ? [db.prepare('UPDATE requests SET published_at=removed_publication_at,removed_publication_at=NULL,removal_reason=NULL,updated_at=? WHERE id=?').bind(now, id)]
      : purgeRequestContent(db, id, now)
  const event = { remove: 'request.removed', restore: 'request.restored', delete: 'request.permanently_deleted' }[action]
  try {
    await db.batch([
      publicationGuard(db, claim, `EXISTS(SELECT 1 FROM requests WHERE id=? AND ${eligible})`, [id, slug]),
      ...change,
      audit(db, actor, 'request', id, event, now),
      db.prepare('DELETE FROM requester_write_guards WHERE id=?').bind(claim),
    ])
  } catch (error) {
    if (String(error).includes('requester_write_admitted')) throw new NativeError('request_publication_conflict', 409, 'This request changed. Refresh before trying again.')
    throw error
  }
}
