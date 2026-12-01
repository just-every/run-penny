import { z } from 'zod'
import { listPredicate, validateListSort } from './list-repository'
import { validateSavedViewFilters, type SavedViewEntity } from './saved-view-search'

export const savedViewInput = z.strictObject({
  name: z.string().trim().min(1).max(120),
  visibility: z.enum(['private', 'shared']),
  filters: z.record(z.string(), z.unknown()),
})

export function savedViewFilters(entity: SavedViewEntity, input: Record<string, unknown>) {
  const filters = validateSavedViewFilters(entity, input)
  listPredicate(entity, filters)
  validateListSort(entity, filters.sort)
  return filters
}
