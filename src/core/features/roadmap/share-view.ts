import type { OperatorRoadmapCard } from '@/core/shared/api/operator'
import type { RoadmapDefinition } from './view-query'

export const roadmapSharePath = '/app/roadmap/share'
export const roadmapShareApi = '/api/operator/roadmap/share'
export const roadmapCsvPath = '/api/operator/roadmap/export.csv'

export const sharedRoadmapFields = ['title', 'summary', 'status'] as const
export type SharedRoadmapItem = Pick<OperatorRoadmapCard, (typeof sharedRoadmapFields)[number]>

export function roadmapShareQuery(definition: RoadmapDefinition, page: number): string {
  const filters = new URLSearchParams()
  for (const [key, value] of Object.entries(definition)) filters.set(key, String(value))
  if (page > 1) filters.set('page', String(page))
  return filters.size ? `?${filters}` : ''
}
