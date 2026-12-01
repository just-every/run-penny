import type { Context, Hono } from 'hono'
import { loopMutation } from '@/core/app/loop-mutation'
import { parseMutationBody, type OperatorMutationEnvironment } from '@/core/app/operator-mutations'
import { integrationOperator } from '../integrations/destinations'
import { ListQueryError, type ListQuery } from './list-query'
import { pagedList, pagedModeration } from './paged-service'
import { savedViewFilters, savedViewInput } from './saved-view-input'
import { createSavedView, findSavedView, listSavedViews } from './saved-view-repository'
import { isSavedViewEntity, validateQueueSearch, type SavedViewEntity } from './saved-view-search'

export function registerSavedViewRoutes(app: Hono<OperatorMutationEnvironment>) {
  app.get('/api/operator/views/:entity', async c => {
    c.header('Cache-Control', 'no-store')
    const entity = c.req.param('entity')
    if (!isSavedViewEntity(entity)) return c.json({ error: 'not_found' }, 404)
    const { actor, db } = await integrationOperator(c.get('runtime'), c.req.raw)
    return c.json(await listSavedViews(db, entity, actor.id))
  })
  app.post('/api/operator/views/:entity', c => loopMutation(c, async (actor, now) => {
    const entity = c.req.param('entity')
    if (!isSavedViewEntity(entity)) return c.json({ error: 'not_found' }, 404)
    const input = await parseMutationBody(c, savedViewInput)
    if (!input) return c.json({ error: 'validation_failed' }, 400)
    try {
      const filters = savedViewFilters(entity, input.filters)
      return c.json(await createSavedView(c.get('runtime').database.binding, entity, actor, now, { ...input, filters }), 201)
    } catch (error) {
      if (error instanceof ListQueryError) return c.json({ error: error.message }, 400)
      throw error
    }
  }))
}

export async function readQueue(c: Context<OperatorMutationEnvironment>, entity: SavedViewEntity) {
  const runtime = c.get('runtime')
  const read = (db: D1Database, query: ListQuery) => entity === 'evidence'
    ? pagedList({ binding: db }, entity, query)
    : pagedModeration({ binding: db }, query)
  try {
    const { view, ...query } = validateQueueSearch(c.req.query())
    if (!view) return c.json(await read(runtime.database.binding, query))
    c.header('Cache-Control', 'no-store')
    const { actor, db } = await integrationOperator(runtime, c.req.raw)
    const savedView = await findSavedView(db, entity, actor.id, view)
    if (!savedView) return c.json({ error: 'not_found' }, 404)
    return c.json({ ...await read(db, { ...savedView.filters, page: query.page }), savedView })
  } catch (error) {
    if (error instanceof ListQueryError) return c.json({ error: error.message }, 400)
    throw error
  }
}
