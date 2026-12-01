import { NativeError } from '../auth/native-tokens'
import type { Row } from '../data/archive'
import { savedRoadmapId, savedRoadmapInput } from './view-query'

export function validateRoadmapViewArchive(data: Record<string, Row[]>) {
 for (const row of data.penny_roadmap_views ?? []) {
  try {
   savedRoadmapId.parse(row.id)
   savedRoadmapInput.parse({ name: row.name, definition: JSON.parse(String(row.definition_json)) })
  } catch {
   throw new NativeError('invalid_roadmap_view_archive', 400)
  }
 }
}
