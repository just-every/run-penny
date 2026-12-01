import type { OperatorRoadmapCard } from '@/core/shared/api/operator'

export const roadmapSharePath = '/app/roadmap/share'
export const roadmapShareApi = '/api/operator/roadmap/share'
export const roadmapCsvPath = '/api/operator/roadmap/export.csv'

export const sharedRoadmapFields = ['title', 'summary', 'status'] as const
export type SharedRoadmapItem = Pick<OperatorRoadmapCard, (typeof sharedRoadmapFields)[number]>

/** Carry the roadmap's filters and page without the separate status draft filters. */
export function roadmapShareQuery(search: string): string {
  const current = new URLSearchParams(search)
  const filters = new URLSearchParams()
  for (const key of ['q', 'tag', 'status', 'sort', 'item', 'active', 'page']) {
    const value = current.get(key)
    if (value) filters.set(key, value)
  }
  return filters.size ? `?${filters}` : ''
}
