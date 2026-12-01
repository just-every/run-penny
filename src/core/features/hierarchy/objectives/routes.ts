import type { Hono } from 'hono'
import { parseMutationBody, type OperatorMutationEnvironment } from '@/core/app/operator-mutations'
import { evidenceMutation } from '../../evidence/admission'
import { objectiveEdit, objectiveId, objectiveInput, objectiveLink } from './input'
import { linkObjective, objectiveCatalog, objectiveOptions, saveObjective } from './repository'

export function registerObjectiveRoutes(app: Hono<OperatorMutationEnvironment>) {
 const path = '/api/operator/hierarchy/objectives'
 app.get('/api/operator/objectives', c => evidenceMutation(c, async (_actor, _now, db) => c.json(await objectiveOptions(db))))
 app.get(path, c => evidenceMutation(c, async (_actor, _now, db) => c.json(await objectiveCatalog(db))))
 app.post(path, c => evidenceMutation(c, async (actor, now, db) => {
  const input = await parseMutationBody(c, objectiveInput)
  if (!input) return c.json({error: 'validation_failed'}, 400)
  return c.json(await saveObjective(db, null, input, actor, now), 201)
 }))
 app.patch(`${path}/:id`, c => evidenceMutation(c, async (actor, now, db) => {
  const id = objectiveId.safeParse(c.req.param('id'))
  const input = await parseMutationBody(c, objectiveEdit)
  if (!id.success || !input) return c.json({error: 'validation_failed'}, 400)
  const {revision, ...objective} = input
  return c.json(await saveObjective(db, id.data, objective, actor, now, revision))
 }))
 app.put(`${path}/:id/link`, c => evidenceMutation(c, async (actor, now, db) => {
  const id = objectiveId.safeParse(c.req.param('id'))
  const input = await parseMutationBody(c, objectiveLink)
  if (!id.success || !input) return c.json({error: 'validation_failed'}, 400)
  await linkObjective(db, id.data, input, actor, now)
  return c.json({ok: true})
 }))
}
