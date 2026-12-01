import type { OperatorRoadmapCard } from '@/core/shared/api/operator'
import { queryString, type ListQuery } from '@/core/features/workspace/list-query'

export const roadmapSharePath = '/app/roadmap/share'
export const roadmapShareApi = '/api/operator/roadmap/share'
export const roadmapCsvPath = '/api/operator/roadmap/export.csv'

export const sharedRoadmapFields = ['title', 'summary', 'status'] as const
export type SharedRoadmapItem = Pick<OperatorRoadmapCard, (typeof sharedRoadmapFields)[number]>

/** Carry the roadmap's filters and page without the separate status draft filters. */
export function roadmapShareQuery({ q, tag, status, sort, item, active, page }: ListQuery): string {
  return queryString({ q, tag, status, sort, item, active, page })
}
