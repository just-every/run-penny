export const EVIDENCE_BATCH_LIMIT = 200
export const evidenceBatchPath = '/api/operator/triage/evidence/batches'

export interface EvidenceBatchInput {
  evidenceIds: string[]
  tagId?: string
  operatorId?: string | null
}

export interface EvidenceBatchPreview {
  id: string
  revision: string
  items: { id: string; canTag: boolean; canAssign: boolean }[]
}

export interface EvidenceBatchResult {
  id: string
  selected: number
  eligible: number
  changed: number
}

export interface EvidenceBatchUndo {
  id: string
  restored: number
  skipped: number
}
