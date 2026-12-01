import { z } from 'zod'
import { ListQueryError, validateListSearch } from '../workspace/list-query'

export const roadmapLayouts = {
 status: 'Status board',
 horizon: 'Now / Next / Later',
 month: 'Month timeline',
 quarter: 'Quarter timeline',
} as const

const id = z.string().trim().min(1).max(160)
export const savedRoadmapId = z.string().regex(/^[0-9A-HJKMNP-TV-Z]{26}$/)
export const roadmapFacets = {
 product: 'Product',
 component: 'Component',
 owner: 'Roadmap owner',
 theme: 'Theme',
 segment: 'Segment',
 linkedTag: 'Linked tag',
} as const

const viewShape = z.object({
 layout: z.enum(['status', 'horizon', 'month', 'quarter']).optional(),
 objective: id.optional(),
 group: z.literal('objective').optional(),
 product: id.optional(),
 component: id.optional(),
 owner: id.optional(),
 theme: id.optional(),
 segment: id.optional(),
 linkedTag: id.optional(),
 q: z.string().trim().min(1).max(200).optional(),
 tag: id.optional(),
 sort: z.enum(['recent', 'age', 'name']).optional(),
 status: z.enum(['exploring', 'planned', 'in_progress', 'shipped', 'dropped']).optional(),
 item: id.optional(),
 active: z.literal(true).optional(),
}).strict()

export const savedRoadmapInput = z.object({
 name: z.string().trim().min(1).max(160),
 definition: viewShape,
}).strict()

export type RoadmapDefinition = z.infer<typeof viewShape>
export type RoadmapFacet = keyof typeof roadmapFacets

interface RoadmapSearch extends RoadmapDefinition {
 view?: string
 page?: number
 updatesQ?: string
 updatesTag?: string
 updatesSort?: string
 updatesPage?: number
}

export function validateRoadmapSearch(input: Record<string, unknown>): RoadmapSearch {
 const list = validateListSearch(input)
 const definition = viewShape.safeParse(Object.fromEntries(
  Object.keys(viewShape.shape).flatMap(key => {
   const value = key === 'active' ? list.active : Object.hasOwn(list, key) ? list[key as keyof typeof list] : input[key]
   return value === undefined || value === '' ? [] : [[key, value]]
  }),
 ))
 if (!definition.success || list.account || list.moderation || list.board || list.decision || list.unreviewed || list.attention) {
  throw new ListQueryError('Invalid roadmap filter or layout')
 }
 const view = input.view === undefined ? undefined : savedRoadmapId.safeParse(input.view)
 if (view && (!view.success || Object.keys(definition.data).length)) {
  throw new ListQueryError('Invalid saved roadmap view address')
 }
 return {
  ...definition.data,
  view: view?.data,
  page: list.page,
  updatesQ: list.updatesQ,
  updatesTag: list.updatesTag,
  updatesSort: list.updatesSort,
  updatesPage: list.updatesPage,
 }
}

export function roadmapDefinition(input: RoadmapSearch): RoadmapDefinition {
 const { view: _view, page: _page, updatesQ: _q, updatesTag: _tag, updatesSort: _sort, updatesPage: _updates, ...definition } = input
 return definition
}

export function roadmapHref(definition: (RoadmapDefinition | { view: string }) & { page?: number }, from?: string): string {
 const query = new URLSearchParams()
 if (from) for (const [key, value] of new URLSearchParams(from)) {
  if (key.startsWith('updates')) query.set(key, value)
 }
 for (const [key, value] of Object.entries(definition)) if (value !== undefined) query.set(key, String(value))
 return '/app/roadmap' + (query.size ? `?${query}` : '')
}

export const roadmapViewsPath = '/api/operator/roadmap/views'

export function invalidRoadmapQuery(search: Record<string, unknown>): boolean {
 try {
  validateRoadmapSearch(search)
  return false
 } catch (error) {
  if (error instanceof ListQueryError) return true
  throw error
 }
}
