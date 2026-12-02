import { canonicalJson, sha256 } from '../../../../base/modules/import-kit/src/d1/index'
import type { SourceRecord } from '../../../../base/modules/import-kit/src/types'
import { FeedbackSourceError } from './ideas'

export const duplicateKind = 'penny-source-duplicate'
export const duplicateReason = 'Identical duplicate source row; one native entry retained.'

/** Base stream pages require unique identities. Preserve repeated occurrences
 * as receipt entries while keeping the actual bytes in the source artifacts. */
export function streamSourceRecords(records: SourceRecord[]): SourceRecord[] {
 const first = new Map<string, SourceRecord>()
 return records.map((record, index) => {
  const key = canonicalJson([record.kind, record.sourceId])
  const previous = first.get(key)
  if (!previous) {
   first.set(key, record)
   return record
  }
  if (previous.payloadHash !== record.payloadHash)
   throw new FeedbackSourceError('Conflicting saved records have the same source ID. Resolve the two versions before applying.', [record.kind, record.sourceId, previous.location.artifact, record.location.artifact])
  const payload = { kind: record.kind, sourceId: record.sourceId }
  return { ...record, kind: duplicateKind, sourceId: sha256(canonicalJson([key,index])), payload, payloadHash: sha256(canonicalJson(payload)) }
 })
}

export function originalOccurrence(record: SourceRecord): SourceRecord {
 if (record.kind !== duplicateKind) return record
 const { kind, sourceId } = record.payload as { kind:string; sourceId:string }
 return { ...record, kind, sourceId }
}
