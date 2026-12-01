import { NativeError } from '../../auth/native-tokens'
import type { Row } from '../../data/archive'
import { objectiveEdit, objectiveId } from './input'

export function validateObjectiveArchive(data: Record<string, Row[]>) {
 for (const row of data.penny_objectives) {
  let keyResults: unknown
  try { keyResults = JSON.parse(String(row.key_results_json)) }
  catch { throw new NativeError('invalid_objective_archive', 400) }
  if (!objectiveId.safeParse(row.id).success || !objectiveEdit.safeParse({
   name: row.name, ownerId: row.owner_id, startsOn: row.starts_on, endsOn: row.ends_on, keyResults, revision: row.revision,
  }).success) throw new NativeError('invalid_objective_archive', 400)
 }
}
