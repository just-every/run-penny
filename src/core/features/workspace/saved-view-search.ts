import { ListQueryError, validateListSearch, type ListQuery } from './list-query'

const filterKeys = {
  evidence: ['q', 'tag', 'sort', 'status', 'account', 'unreviewed', 'item'],
  requests: ['q', 'tag', 'sort', 'status', 'account', 'moderation', 'board', 'decision', 'item'],
} as const

export const savedViewId = /^[0-7][0-9A-HJKMNP-TV-Z]{25}$/

export type SavedViewEntity = keyof typeof filterKeys
export type SavedViewVisibility = 'private' | 'shared'
export interface SavedViewSummary {
  id: string
  name: string
  visibility: SavedViewVisibility
}
export interface SavedView extends SavedViewSummary {
  filters: ListQuery
}

export function isSavedViewEntity(entity: string): entity is SavedViewEntity {
  return entity === 'evidence' || entity === 'requests'
}

export function savedViewsEndpoint(entity: SavedViewEntity) {
  return `/api/operator/views/${entity}`
}

export function pickSavedViewFilters(entity: SavedViewEntity, params: URLSearchParams) {
  return Object.fromEntries(filterKeys[entity].flatMap(key => {
    const value = params.get(key)
    return value && (key !== 'unreviewed' || value === 'true') ? [[key, value]] : []
  }))
}

export function validateSavedViewFilters(entity: SavedViewEntity, input: Record<string, unknown>): ListQuery {
  const keys: readonly string[] = filterKeys[entity]
  if (Object.keys(input).some(key => !keys.includes(key))) throw new ListQueryError('Unsupported saved view filter')
  if (input.unreviewed !== undefined && input.unreviewed !== true && input.unreviewed !== 'true') {
    throw new ListQueryError('Invalid unreviewed filter')
  }
  return validateListSearch(input)
}

export function validateQueueSearch(input: Record<string, unknown>): ListQuery & { view?: string } {
  const query = validateListSearch(input)
  if (input.view === undefined) return query
  if (typeof input.view !== 'string' || !savedViewId.test(input.view)) {
    throw new ListQueryError('Invalid saved view')
  }
  return { ...query, view: input.view }
}
