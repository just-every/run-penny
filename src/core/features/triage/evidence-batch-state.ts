import { digest } from '../auth/native-tokens'
import { activeOwner } from '../ownership/repository'
import type { EvidenceBatchInput } from './evidence-batch-types'

// The inbox and its individual tag and assignment actions admit every active
// operator in this installation. A record outside that scope appears missing.
export const evidenceBatchState = `json_object(
  'updatedAt', e.updated_at,
  'versionId', (SELECT id FROM evidence_versions WHERE evidence_id=e.id ORDER BY version_number DESC LIMIT 1),
  'owner', json((SELECT json_object('id',operator_id,'updatedAt',updated_at) FROM penny_evidence_owners WHERE evidence_id=e.id)),
  'tagAt', (SELECT created_at FROM evidence_tag_assignments WHERE evidence_id=e.id AND tag_id=choice.tag_id)
)`

type Selection = [id: string, canTag: 0 | 1, canAssign: 0 | 1, state: {
  owner: { id: string | null; updatedAt: string } | null
  tagAt: string | null
} | null]

export function evidenceBatchSelection(input: EvidenceBatchInput) {
  const sql = `SELECT json_group_array(json_array(s.value,
    e.id IS NOT NULL AND EXISTS(SELECT 1 FROM tags WHERE id=choice.tag_id),
    e.id IS NOT NULL AND choice.assign_owner AND (choice.owner_id IS NULL OR ${activeOwner}),
    json(CASE WHEN e.id IS NOT NULL THEN ${evidenceBatchState} END)
  ) ORDER BY s.key) AS selection
  FROM json_each(?) s LEFT JOIN evidence_items e ON e.id=s.value
  CROSS JOIN (SELECT ? AS tag_id, ? AS owner_id, ? AS assign_owner) choice`
  return { sql, params: [input.operatorId ?? null, JSON.stringify(input.evidenceIds), input.tagId ?? null,
    input.operatorId ?? null, Number(Object.hasOwn(input, 'operatorId'))] }
}

export function selectionFromJson(selection: string): Selection[] {
  return JSON.parse(selection) as Selection[]
}

export function evidenceBatchRevision(id: string, actor: string, input: EvidenceBatchInput, selection: string) {
  const content = JSON.stringify([id, actor, input.tagId, Object.hasOwn(input, 'operatorId'), input.operatorId, selection])
  return digest(content)
}
