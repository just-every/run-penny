import { NativeError } from '../auth/native-tokens'
import type { Row } from '../data/archive'
import { savedViewFilters, savedViewInput } from './saved-view-input'
import { isSavedViewEntity, savedViewId } from './saved-view-search'

export function validateSavedViewArchive(data: Record<string, Row[]>) {
  const operators = new Map(data.operators.map(row => [row.id, row]))
  for (const row of data.penny_saved_views) {
    const creator = operators.get(row.created_by_operator_id)
    if (!savedViewId.test(String(row.id)) || typeof row.entity !== 'string' || !isSavedViewEntity(row.entity) ||
      !creator || (row.visibility === 'private' && String(creator.email).endsWith('@erased.invalid'))) {
      throw new NativeError('invalid_saved_view_archive', 400)
    }
    try {
      const view = savedViewInput.parse({ name: row.name, visibility: row.visibility, filters: JSON.parse(String(row.filters_json)) })
      savedViewFilters(row.entity, view.filters)
    } catch {
      throw new NativeError('invalid_saved_view_archive', 400)
    }
  }
}
