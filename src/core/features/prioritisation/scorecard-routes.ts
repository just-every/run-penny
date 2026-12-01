import type { Hono } from 'hono'
import { parseMutationBody, type OperatorMutationEnvironment } from '@/core/app/operator-mutations'
import { evidenceMutation } from '../evidence/admission'
import { segmentId } from '../segments/input'
import { changeScorecard, newScorecard, scorecardId, scorecardPath, scoreInput } from './scorecard-model'
import { readScorecard } from './scorecard-ranking'
import { createScorecard, listScorecards, reviseScorecard, saveScore } from './scorecard-repository'

export function registerScorecardRoutes(app: Hono<OperatorMutationEnvironment>) {
 app.get(scorecardPath, c => evidenceMutation(c, async (_actor, _now, db) => c.json(await listScorecards(db))))
 app.get(`${scorecardPath}/:id`, c => evidenceMutation(c, async (actor, _now, db) => {
  const id = scorecardId.safeParse(c.req.param('id'))
  const segment = segmentId.optional().safeParse(c.req.query('segment'))
  if (!id.success || !segment.success) return c.json({ error: 'validation_failed' }, 400)
  return c.json(await readScorecard(db, id.data, segment.data ?? null, actor))
 }))
 app.post(scorecardPath, c => evidenceMutation(c, async (actor, now, db) => {
  const value = await parseMutationBody(c, newScorecard)
  if (!value) return c.json({ error: 'validation_failed' }, 400)
  return c.json(await createScorecard(db, value, actor, now), 201)
 }))
 app.put(`${scorecardPath}/:id`, c => evidenceMutation(c, async (actor, now, db) => {
  const id = scorecardId.safeParse(c.req.param('id'))
  const value = await parseMutationBody(c, changeScorecard)
  if (!id.success || !value) return c.json({ error: 'validation_failed' }, 400)
  return c.json(await reviseScorecard(db, id.data, value, actor, now))
 }))
 app.put(`${scorecardPath}/:id/ideas/:ideaId`, c => evidenceMutation(c, async (actor, now, db) => {
  const id = scorecardId.safeParse(c.req.param('id'))
  const idea = scorecardId.safeParse(c.req.param('ideaId'))
  const value = await parseMutationBody(c, scoreInput)
  if (!id.success || !idea.success || !value) return c.json({ error: 'validation_failed' }, 400)
  return c.json(await saveScore(db, id.data, idea.data, value, actor, now))
 }))
}
