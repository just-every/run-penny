import type { Hono } from 'hono'
import { z } from 'zod'
import type { OperatorMutationEnvironment } from '@/core/app/operator-mutations'
import { createUlid } from '@/core/shared/ulid'
import { NativeError } from '../auth/native-tokens'
import { parseInput } from '../auth/native-routes'
import { ownerMutation } from '../auth/owner-mutation'
import { audit } from '../decisions/write-support'
import { integrationOperator } from '../integrations/destinations'
import { questionList, recordId } from './questions'
import { readForm } from './repository'

const updateInput = z.object({ revision: recordId.nullable(), questions: questionList }).strict()

async function boardId(db: D1Database, slug: string) {
 const board = await db.prepare('SELECT id FROM boards WHERE slug=?').bind(slug).first<string>('id')
 if (!board) throw new NativeError('not_found', 404)
 return board
}

export function registerSubmissionFormRoutes(app: Hono<OperatorMutationEnvironment>) {
 app.get('/api/operator/boards/:slug/submission-form', async c => {
  c.header('Cache-Control', 'no-store')
  const { db, session } = await integrationOperator(c.get('runtime'), c.req.raw)
  return c.json({ ...await readForm(db, await boardId(db, c.req.param('slug'))), canConfigure: session.operator.role === 'owner' })
 })
 app.put('/api/operator/boards/:slug/submission-form', async c => {
  const { db, actor } = await ownerMutation(c.get('runtime'), c.req.raw)
  const input = await parseInput(c.req.raw, updateInput)
  const id = await boardId(db, c.req.param('slug')), revision = createUlid(), now = new Date().toISOString()
  try {
   await db.batch([
    db.prepare(`SELECT CASE WHEN (SELECT revision FROM penny_board_submission_forms WHERE board_id=?) IS ?
     THEN 1 ELSE json('submission_form_changed') END`).bind(id, input.revision),
    db.prepare(`INSERT INTO penny_board_submission_forms(board_id,revision,questions_json,updated_at) VALUES(?,?,?,?)
     ON CONFLICT(board_id) DO UPDATE SET revision=excluded.revision,questions_json=excluded.questions_json,updated_at=excluded.updated_at`)
     .bind(id, revision, JSON.stringify(input.questions), now),
    audit(db, actor.id, 'board', id, 'board.submission_form_saved', now),
   ])
  } catch (error) {
   if (String(error).includes('malformed JSON')) throw new NativeError('submission_form_changed', 409)
   throw error
  }
  return c.json({ revision, questions: input.questions, canConfigure: true })
 })
}
