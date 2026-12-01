import type { Context } from 'hono'
import { z } from 'zod'
import type { OperatorMutationEnvironment } from '@/core/app/operator-mutations'
import { parseInput } from '../auth/native-routes'
import { NativeError } from '../auth/native-tokens'
import { audit } from '../decisions/write-support'
import { integrationOperator } from '../integrations/destinations'
import { guardedDatabase } from '../integrations/guarded-database'
import { sessionGuard } from '../integrations/keys'
import { segmentId } from '../segments/input'
import { decodeRoadmapSettings, settingsInput, type StatusRoadmapSettings, type StoredRoadmapSettings } from './status-roadmap-settings'

export const namedRoadmapSlug = z.string().regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/).max(80)
const itemIds = z.array(z.string().min(1).max(128)).max(250).refine(ids => ids.length === new Set(ids).size)
const roadmapInput = z.object({
 name: z.string().trim().min(1).max(120),
 segmentId: segmentId.nullable(),
 settings: settingsInput,
 itemIds,
}).strict()
const createInput = roadmapInput.extend({ slug: namedRoadmapSlug })
const editInput = roadmapInput.extend({ updatedAt: z.string().min(1).max(40) })

export interface NamedRoadmapInput {
 name: string
 segmentId: string | null
 settings: StatusRoadmapSettings
 itemIds: string[]
}
export interface OperatorNamedRoadmap extends NamedRoadmapInput {
 slug: string
 audience: 'public' | 'segment'
 updatedAt: string
}
export interface OperatorNamedRoadmaps {
 roadmaps: OperatorNamedRoadmap[]
 segments: { id: string; name: string }[]
 items: { id: string; title: string; available: boolean }[]
}
type RoadmapRow = StoredRoadmapSettings & Omit<OperatorNamedRoadmap, 'settings' | 'itemIds'>
const projectable = `p.approved_at IS NOT NULL AND p.withdrawn_at IS NULL AND p.public_slug IS NOT NULL
 AND i.status IN ('exploring','planned','in_progress','shipped')
 AND (p.board_id IS NULL OR (b.visibility='public' AND b.archived_at IS NULL))`

export async function listNamedRoadmapSettings(c: Context<OperatorMutationEnvironment>) {
 const { session, db } = await integrationOperator(c.get('runtime'), c.req.raw)
 if (session.operator.role !== 'owner') throw new NativeError('owner_required', 403)
 const [roadmaps, placements, segments, items] = await db.batch([
  db.prepare(`SELECT slug,name,source,board_slugs_json AS boards,columns_json AS columns,shipped_days AS shippedDays,
   audience,segment_id AS segmentId,updated_at AS updatedAt FROM penny_named_roadmaps ORDER BY name,slug`),
  db.prepare('SELECT roadmap_slug AS slug,roadmap_item_id AS id FROM penny_named_roadmap_items WHERE listed=1 ORDER BY roadmap_item_id'),
  db.prepare('SELECT id,name FROM penny_segments ORDER BY name,id'),
  db.prepare(`SELECT i.id,CASE WHEN ${projectable} THEN p.public_title ELSE i.title END AS title,CASE WHEN ${projectable} THEN 1 ELSE 0 END AS available
    FROM roadmap_items i LEFT JOIN roadmap_publications p ON p.roadmap_item_id=i.id LEFT JOIN boards b ON b.id=p.board_id
    ORDER BY title,i.id`),
 ])
 const byRoadmap = new Map<string,string[]>()
 for (const {slug,id} of placements.results as {slug:string;id:string}[]) {
  const ids = byRoadmap.get(slug) ?? []
  ids.push(id)
  byRoadmap.set(slug, ids)
 }
 c.header('Cache-Control', 'no-store')
 return c.json({
  roadmaps: (roadmaps.results as unknown as RoadmapRow[]).map(row => ({
   slug: row.slug, name: row.name, audience: row.audience, segmentId: row.segmentId, updatedAt: row.updatedAt,
   settings: decodeRoadmapSettings(row), itemIds: byRoadmap.get(row.slug) ?? [],
  })),
  segments: segments.results as OperatorNamedRoadmaps['segments'],
  items: (items.results as { id:string; title:string; available:number }[]).map(item => ({ ...item, available: item.available === 1 })),
 } satisfies OperatorNamedRoadmaps)
}

export async function saveNamedRoadmap(c: Context<OperatorMutationEnvironment>) {
 const runtime = c.get('runtime'), { session, actor } = await integrationOperator(runtime, c.req.raw)
 if (session.operator.role !== 'owner') throw new NativeError('owner_required', 403)
 const updating = c.req.method === 'PUT'
 const input = updating ? await parseInput(c.req.raw, editInput) : await parseInput(c.req.raw, createInput)
 const slug = 'slug' in input ? input.slug : namedRoadmapSlug.safeParse(c.req.param('slug')).data
 if (!slug) throw new NativeError('validation_failed', 400)
 if (input.settings.source === 'request_statuses' && input.itemIds.length) {
  throw new NativeError('roadmap_selection_unavailable', 422, 'Choose Approved roadmap items before selecting items.')
 }

 const native = runtime.database.binding
 const selection = JSON.stringify(input.itemIds), boards = JSON.stringify(input.settings.boardSlugs)
 const target = await native.prepare('SELECT updated_at FROM penny_named_roadmaps WHERE slug=?').bind(slug).first<string>('updated_at')
 if (updating && !target) throw new NativeError('not_found', 404)
 if ('updatedAt' in input ? target !== input.updatedAt : target) {
  throw new NativeError('roadmap_conflict', 409, 'This roadmap or address has already changed. Reload the roadmap settings and try again.')
 }
 const valid = `(? IS NULL OR EXISTS(SELECT 1 FROM penny_segments WHERE id=?))
  AND NOT EXISTS(SELECT 1 FROM json_each(?) selected WHERE NOT EXISTS(
   SELECT 1 FROM boards b WHERE b.slug=selected.value AND b.visibility='public' AND b.archived_at IS NULL
  ))
  AND NOT EXISTS(SELECT 1 FROM json_each(?) selected WHERE NOT EXISTS(
   SELECT 1 FROM roadmap_items i WHERE i.id=selected.value
  ))`
 const args = [input.segmentId, input.segmentId, boards, selection]
 if (!await native.prepare(`SELECT (${valid}) AS allowed`).bind(...args).first('allowed')) {
  throw new NativeError('roadmap_selection_unavailable', 422, 'Choose an available segment, public boards and roadmap items.')
 }

 const guard = sessionGuard(session)
 guard.sql += ` AND EXISTS(SELECT 1 FROM oa_operators WHERE id=? AND role='owner') AND (${valid})
  AND (SELECT updated_at FROM penny_named_roadmaps WHERE slug=?) IS ?`
 guard.params.push(session.operatorId, ...args, slug, target)
 const db = guardedDatabase(native, guard)
 const now = new Date(Math.max(Date.now(), target ? Date.parse(target) + 1 : 0)).toISOString()
 const { name, settings, segmentId: audienceId } = input
 const values = [name, settings.source, boards, JSON.stringify(settings.columns), settings.shippedDays, audienceId ? 'segment' : 'public', audienceId]
 await db.batch([
  updating
   ? db.prepare('UPDATE penny_named_roadmaps SET name=?,source=?,board_slugs_json=?,columns_json=?,shipped_days=?,audience=?,segment_id=?,updated_at=? WHERE slug=?').bind(...values, now, slug)
   : db.prepare('INSERT INTO penny_named_roadmaps(name,source,board_slugs_json,columns_json,shipped_days,audience,segment_id,slug,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?)').bind(...values, slug, now, now),
  ...(settings.source === 'approved_items' ? [
   db.prepare('UPDATE penny_named_roadmap_items SET listed=0 WHERE roadmap_slug=? AND listed=1 AND roadmap_item_id NOT IN (SELECT value FROM json_each(?))').bind(slug, selection),
   db.prepare(`INSERT INTO penny_named_roadmap_items(roadmap_slug,roadmap_item_id,listed)
   SELECT ?,value,1 FROM json_each(?) WHERE true ON CONFLICT(roadmap_slug,roadmap_item_id) DO UPDATE SET listed=1`).bind(slug, selection),
  ] : []),
  audit(db, actor.id, 'named_roadmap', slug, updating ? 'roadmap.named_updated' : 'roadmap.named_published', now),
 ])
 c.header('Cache-Control', 'no-store')
 return c.json({ slug }, updating ? 200 : 201)
}
