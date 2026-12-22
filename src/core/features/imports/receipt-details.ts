import type { ImportPlan, Json, SourceRecord } from '../../../../base/modules/import-kit/src/types'
import type { NativeImportValue } from './types'
import { asObject, reference } from './mapping-support'

/** Facts read from the plan beside the stored receipt. They are computed when a
 * receipt is shown and never stored, so a receipt kept by an earlier import still
 * matches its plan byte for byte. */
export interface VoteDifference { sourceId: string; title: string; sourceTotal: number; listed: number; arrived: number; reason: string }
export interface ReceiptDetails {
 /** Fields that are not mapped and actually held something, unlike `omissions`, which also counts empty ones. */
 heldValues: { kind: string; field: string; count: number }[]
 voteTotals?: { posts: number; matched: number; different: number; differences: VoteDifference[]; truncated: boolean }
 duplicates?: { kind: string; count: number }[]
}
const shown = 200
const unmapped = 'Retained in the private original; not mapped to product behavior.'
const holdsSomething = (value: Json | undefined): boolean => value !== null && value !== undefined && value !== '' && value !== false && value !== 0
 && (typeof value !== 'object' || (Array.isArray(value) ? value : Object.values(value)).some(holdsSomething))
type Committed = Map<string, { owned: boolean; reversed: boolean }>

export function detailsAccumulator(committed?: Committed) {
 const held = new Map<string, ReceiptDetails['heldValues'][number]>()
 const posts = new Map<string, { title: string; total: number }>(), votes = new Map<string, { voters: Set<string>; rows: number; arrived: number }>()
 let voteFiles = false
 const post = (id: string) => { const entry = votes.get(id) ?? { voters: new Set<string>(), rows: 0, arrived: 0 }; votes.set(id, entry); return entry }
 const countHeld = (record: SourceRecord, fields: string[]) => {
  const payload = asObject(record.payload)
  for (const field of fields) if (holdsSomething(payload[field])) { const key = record.kind + '\0' + field, item = held.get(key) ?? { kind: record.kind, field, count: 0 }; item.count++; held.set(key, item) }
 }
 const add = (plan: ImportPlan) => {
  for (const entry of plan.entries) {
   const record = entry.source
   if (entry.erased || !record.payload || typeof record.payload !== 'object' || Array.isArray(record.payload)) continue
   countHeld(record, entry.unmapped.filter(item => item.reason === unmapped).map(item => item.field ?? ''))
   const payload = asObject(record.payload)
   if (record.kind === 'posts' && payload._format === undefined && typeof payload.score === 'number') posts.set(record.sourceId, { title: String(payload.title ?? ''), total: payload.score })
   if (record.kind !== 'votes' || payload._format !== undefined) continue
   voteFiles = true
   const count = post(reference(payload.post)), state = committed?.get(entry.identity)
   count.rows++; count.voters.add(reference(payload.voter))
   const created = entry.effects.some(effect => (effect.value as unknown as NativeImportValue).rows.some(row => row.table === 'request_vote_contributions'))
   count.arrived += Number(created && !entry.rejection && (!committed || Boolean(state && !state.reversed)))
  }
 }
 const finish = (): ReceiptDetails => {
  const differences: VoteDifference[] = []
  for (const [sourceId, { title, total }] of posts) {
   const count = votes.get(sourceId) ?? { voters: new Set<string>(), rows: 0, arrived: 0 }, listed = count.voters.size, again = count.rows - listed
   if (count.arrived === total) continue
   const reasons = [
    ...(voteFiles ? [] : ['no saved votes file was supplied']),
    ...(again ? [`the voter list names the same person ${again === 1 ? 'twice' : `again ${again} times`}; a person counts once here`] : []),
    ...(voteFiles && total > count.rows ? [`the source total counts ${total - count.rows} more than its own voter list names; no voter is invented`] : []),
    ...(total < count.rows ? [`the voter list holds ${count.rows - total} more than the source total`] : []),
    ...(count.arrived < listed ? [`${listed - count.arrived} listed ${listed - count.arrived === 1 ? 'vote is' : 'votes are'} not in Penny`] : []),
   ]
   differences.push({ sourceId, title, sourceTotal: total, listed, arrived: count.arrived, reason: reasons.join('; ') })
  }
  differences.sort((a, b) => Math.abs(b.sourceTotal - b.arrived) - Math.abs(a.sourceTotal - a.arrived) || a.sourceId.localeCompare(b.sourceId))
  return { heldValues: [...held.values()], ...(posts.size ? { voteTotals: { posts: posts.size, matched: posts.size - differences.length, different: differences.length, differences: differences.slice(0, shown), truncated: differences.length > shown } } : {}) }
 }
 return { add, finish }
}

/** A saved page can overlap the next one. The same row twice is one record; two
 * different versions of one record are never guessed between. */
export function distinctRecords(records: SourceRecord[]): { records: SourceRecord[]; duplicates: { kind: string; count: number }[]; differing: { kind: string; sourceId: string }[] } {
 const seen = new Map<string, string>(), counts = new Map<string, number>(), differing: { kind: string; sourceId: string }[] = []
 const kept = records.filter(record => {
  const key = record.kind + '\0' + record.sourceId, prior = seen.get(key)
  if (prior === undefined) { seen.set(key, record.payloadHash); return true }
  if (prior === record.payloadHash) { counts.set(record.kind, (counts.get(record.kind) ?? 0) + 1); return false }
  if (!differing.some(item => item.kind === record.kind && item.sourceId === record.sourceId)) differing.push({ kind: record.kind, sourceId: record.sourceId })
  return true
 })
 return { records: kept, duplicates: [...counts].map(([kind, count]) => ({ kind, count })), differing }
}
