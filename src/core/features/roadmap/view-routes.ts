import type { Context, Hono } from 'hono'
import type { OperatorRoadmapCard } from '@/core/shared/api/operator'
import { MutationError, mutationFailure, parseMutationBody, type OperatorMutationEnvironment } from '@/core/app/operator-mutations'
import { decisionDatabase } from '../decisions/authority'
import { evidenceMutation } from '../evidence/admission'
import { workspaceDate } from '../settings/workspace-clock'
import { ListQueryError, type OperatorPage } from '../workspace/list-query'
import { pagedList } from '../workspace/paged-service'
import { roadmapFacetChoices, roadmapPredicate } from './view-filters'
import { roadmapDefinition, roadmapViewsPath, savedRoadmapInput, validateRoadmapSearch, type RoadmapDefinition } from './view-query'
import { listRoadmapViews, readRoadmapView, saveRoadmapView, type SavedRoadmapView } from './views'

export interface RoadmapPageData extends OperatorPage<OperatorRoadmapCard> {
 definition: RoadmapDefinition
 saved: SavedRoadmapView | null
 today: string
}

export interface RoadmapViewOptions {
 facets: Awaited<ReturnType<typeof roadmapFacetChoices>>
 saved: SavedRoadmapView[]
}

async function readRoadmap(c: Context<OperatorMutationEnvironment>, read: (db: D1Database) => Promise<Response>) {
 c.header('Cache-Control', 'no-store')
 try {
  return await read(await decisionDatabase(c.get('runtime'), c.req.raw))
 } catch (error) {
  return mutationFailure(c, error instanceof ListQueryError ? new MutationError(400, error.message) : error)
 }
}

export function registerRoadmapViewRoutes(app: Hono<OperatorMutationEnvironment>) {
 app.get('/api/operator/roadmap', c => readRoadmap(c, async db => {
  const input = validateRoadmapSearch(c.req.query())
  const view = input.view ? await readRoadmapView(db, input.view) : null
  const definition = view?.definition ?? roadmapDefinition(input)
  const database = { binding: db }
  const [page, today] = await Promise.all([
   pagedList(database, 'roadmap', { ...definition, page: input.page }, roadmapPredicate(definition)),
   workspaceDate({ ...c.get('runtime'), database }, new Date().toISOString()),
  ])
  return c.json({
   ...page,
   definition,
   saved: view ? { id: view.id, name: view.name } : null,
   today,
  })
 }))
 app.get(roadmapViewsPath, c => readRoadmap(c, async db => {
  const [facets, saved] = await Promise.all([roadmapFacetChoices(db), listRoadmapViews(db)])
  return c.json({ facets, saved } satisfies RoadmapViewOptions)
 }))
 app.post(roadmapViewsPath, c => evidenceMutation(c, async (actor, now, db) => {
  const input = await parseMutationBody(c, savedRoadmapInput)
  if (!input) return c.json({ error: 'validation_failed' }, 400)
  return c.json(await saveRoadmapView(db, input, actor, now), 201)
 }))
}
