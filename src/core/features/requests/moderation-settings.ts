import type { Hono } from 'hono'
import { z } from 'zod'
import type { OperatorMutationEnvironment } from '@/core/app/operator-mutations'
import { createUlid } from '@/core/shared/ulid'
import { parseInput } from '../auth/native-routes'
import { NativeError } from '../auth/native-tokens'
import { integrationOperator } from '../integrations/destinations'
import { guardedDatabase } from '../integrations/guarded-database'
import { sessionGuard } from '../integrations/keys'
import { moderationModes, type ModerationMode } from './moderation-policy'

const settingsPath = '/api/operator/boards/:slug/moderation'
const settingsInput = z.object({ mode: z.enum(moderationModes) }).strict()
const canConfigure = (role: string) => role === 'owner' || role === 'admin'

export function registerBoardModerationSettings(app: Hono<OperatorMutationEnvironment>) {
  app.get(settingsPath, async c => {
    const { db, session } = await integrationOperator(c.get('runtime'), c.req.raw)
    const board = await db.prepare("SELECT moderation_mode AS mode FROM boards WHERE slug=? AND visibility='public'")
      .bind(c.req.param('slug')).first<{ mode: ModerationMode }>()
    if (!board) throw new NativeError('not_found', 404)
    return c.json({ mode: board.mode, canConfigure: canConfigure(session.operator.role) })
  })

  app.put(settingsPath, async c => {
    const runtime = c.get('runtime')
    const { session, actor } = await integrationOperator(runtime, c.req.raw)
    if (!canConfigure(session.operator.role)) throw new NativeError('board_moderation_authority_required', 403)
    const { mode } = await parseInput(c.req.raw, settingsInput)
    const guard = sessionGuard(session)
    guard.sql += " AND EXISTS(SELECT 1 FROM oa_operators WHERE id=? AND role IN ('owner','admin'))"
    guard.params.push(session.operatorId)
    const db = guardedDatabase(runtime.database.binding, guard)
    const slug = c.req.param('slug'), now = new Date().toISOString()
    const [result] = await db.batch([
      db.prepare("UPDATE boards SET moderation_mode=?,updated_at=? WHERE slug=? AND visibility='public' RETURNING id").bind(mode, now, slug),
      db.prepare(`INSERT INTO audit_entries(id,actor_type,actor_id,action,entity_type,entity_id,details_json,occurred_at,created_at,updated_at)
        SELECT ?,'operator',?,'board.moderation_settings_saved','board',id,?,?,?,? FROM boards WHERE slug=? AND changes()=1`)
        .bind(createUlid(), actor.id, JSON.stringify({ mode }), now, now, now, slug),
    ])
    if (!result.results.length) throw new NativeError('not_found', 404)
    return c.json({ mode })
  })
}
