import type { Hono } from 'hono'
import type { OperatorMutationEnvironment } from '@/core/app/operator-mutations'
import { operatorSession } from '../auth/operator'
import { NativeError } from '../auth/native-tokens'
import { sessionReadGuard } from '../integrations/keys'
import { readDatabase } from '../integrations/read-database'
import { encodeCsv } from '../reports/csv'
import { listIds } from '../workspace/list-repository'
import { boundedIds, ListQueryError, validateListSearch, type ListQuery } from '../workspace/list-query'
import { roadmapCsvPath, roadmapShareApi, sharedRoadmapFields as fields, type SharedRoadmapItem } from './share-view'

async function readSharedRoadmap(binding: D1Database, query: ListQuery) {
  const { ids, ...page } = await listIds({ binding }, 'roadmap', query)
  const { results } = await binding.prepare(`
    SELECT x.id, ${fields.map(field => `x.${field}`).join(', ')}
    FROM roadmap_items x${boundedIds('x', ids)}
  `).bind(...ids).all<SharedRoadmapItem & { id: string }>()
  const rows = new Map(results.map(({ id, ...item }) => [id, item]))
  const items = ids.flatMap(id => {
    const row = rows.get(id)
    return row ? [row] : []
  })
  return { ...page, items }
}

export function registerRoadmapShareRoutes(app: Hono<OperatorMutationEnvironment>) {
  for (const path of [roadmapShareApi, roadmapCsvPath]) {
    app.get(path, async c => {
      c.header('Cache-Control', 'private, no-store')
      c.header('X-Content-Type-Options', 'nosniff')
      const runtime = c.get('runtime')
      const session = await operatorSession(runtime, c.req.raw)
      if (!session) throw new NativeError('unauthenticated', 401)
      const binding = readDatabase(runtime.database.binding, sessionReadGuard(session))
      try {
        const page = await readSharedRoadmap(binding, validateListSearch(c.req.query()))
        if (path === roadmapShareApi) return c.json(page)
        c.header('Content-Type', 'text/csv; charset=utf-8')
        c.header('Content-Disposition', 'attachment; filename="penny-roadmap.csv"')
        return c.body(encodeCsv([fields, ...page.items.map(item => fields.map(field => item[field]))]))
      } catch (error) {
        if (error instanceof ListQueryError) return c.json({ error: error.message }, 400)
        throw error
      }
    })
  }
}
