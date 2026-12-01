import { createUlid } from '@/core/shared/ulid'
import { audit } from '../decisions/write-support'
import type { ListQuery } from './list-query'
import type { SavedView, SavedViewEntity, SavedViewSummary } from './saved-view-search'

const visibleToOperator = "entity=? AND (visibility='shared' OR created_by_operator_id=?)"

export async function listSavedViews(db: D1Database, entity: SavedViewEntity, actor: string) {
  const { results } = await db.prepare(`SELECT id,name,visibility FROM penny_saved_views
    WHERE ${visibleToOperator} ORDER BY name COLLATE NOCASE,id`).bind(entity, actor).all<SavedViewSummary>()
  return results
}

export async function findSavedView(db: D1Database, entity: SavedViewEntity, actor: string, id: string): Promise<SavedView | null> {
  const row = await db.prepare(`SELECT id,name,visibility,filters_json FROM penny_saved_views
    WHERE ${visibleToOperator} AND id=?`).bind(entity, actor, id).first<SavedViewSummary & { filters_json: string }>()
  if (!row) return null
  const { filters_json, ...summary } = row
  return { ...summary, filters: JSON.parse(filters_json) as ListQuery }
}

export async function createSavedView(db: D1Database, entity: SavedViewEntity, actor: string, now: string, input: Omit<SavedView, 'id'>) {
  const id = createUlid()
  await db.batch([
    db.prepare(`INSERT INTO penny_saved_views(id,entity,name,visibility,filters_json,created_by_operator_id,created_at)
      VALUES(?,?,?,?,?,?,?)`).bind(id, entity, input.name, input.visibility, JSON.stringify(input.filters), actor, now),
    audit(db, actor, 'saved_view', id, 'saved_view.created', now),
  ])
  return { id }
}
