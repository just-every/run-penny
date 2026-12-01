import { MutationError } from '@/core/app/operator-mutations'
import { createUlid } from '@/core/shared/ulid'
import { audit } from '../decisions/write-support'
import { savedRoadmapInput } from './view-query'
import type { z } from 'zod'

export interface SavedRoadmapView {
 id: string
 name: string
}

export async function listRoadmapViews(db: D1Database) {
 const result = await db.prepare('SELECT id,name FROM penny_roadmap_views ORDER BY name,id').all<SavedRoadmapView>()
 return result.results
}

export async function readRoadmapView(db: D1Database, id: string) {
 const row = await db.prepare('SELECT name,definition_json FROM penny_roadmap_views WHERE id=?').bind(id)
  .first<{ name: string; definition_json: string }>()
 if (!row) throw new MutationError(404, 'Saved roadmap view not found.')
 return { id, ...savedRoadmapInput.parse({ name: row.name, definition: JSON.parse(row.definition_json) }) }
}

export async function saveRoadmapView(db: D1Database, input: z.infer<typeof savedRoadmapInput>, actor: string, now: string) {
 const id = createUlid(), definition = JSON.stringify(input.definition)
 try {
  await db.batch([
   db.prepare('INSERT INTO penny_roadmap_views(id,name,definition_json,created_at) VALUES(?,?,?,?)')
    .bind(id, input.name, definition, now),
   audit(db, actor, 'roadmap_view', id, 'roadmap_view.created', now),
  ])
 } catch (error) {
  if (!String(error).includes('UNIQUE constraint failed: penny_roadmap_views.name, penny_roadmap_views.definition_json')) throw error
  const existing = await db.prepare('SELECT id FROM penny_roadmap_views WHERE name=? AND definition_json=?')
   .bind(input.name, definition).first<{ id: string }>()
  if (!existing) throw error
  return existing
 }
 return { id }
}
