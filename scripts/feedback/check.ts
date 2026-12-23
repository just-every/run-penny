import { feedbackMapping } from '../../src/core/features/imports/mapping'
import { asObject } from '../../src/core/features/imports/mapping-support'
import { detailsAccumulator, distinctRecords } from '../../src/core/features/imports/receipt-details'
import { readSavedFeedback } from '../../src/core/features/imports/source'
import { savedFeedbackInput } from '../../src/core/features/imports/source-schema'
import { importBounds, type SavedFeedbackInput } from '../../src/core/features/imports/types'
import type { ImportPlan } from '../../base/modules/import-kit/src/types'

/** The same reader and mapping the owner's preview runs, over the saved files
 * alone: no installation, session or database. It writes nothing and proves no
 * more than the files do; the owner's preview still decides. */
export async function checkSavedFeedback(value: unknown) {
  const input: SavedFeedbackInput = savedFeedbackInput(value)
  const source = await readSavedFeedback(input), mapping = feedbackMapping(source, 'offline-check')
  const { records, duplicates, differing } = distinctRecords(source.records)
  const entries = records.map(record => ({ source: record, identity: record.kind + '\0' + record.sourceId, unmapped: [], ...mapping.map(record) }))
  const details = detailsAccumulator()
  details.add({ entries } as unknown as ImportPlan)
  const refused = entries.filter(entry => entry.rejection), kinds: Record<string, number> = {}, notes: Record<string, { count: number; examples: string[] }> = {}
  for (const entry of entries) {
    kinds[entry.source.kind] = (kinds[entry.source.kind] ?? 0) + 1
    // A field nobody mapped is counted under heldValues. What is left is a gap in the record itself.
    for (const note of entry.unmapped.filter(item => !item.reason.startsWith('Retained in the private original'))) {
      const item = notes[note.reason] ??= { count: 0, examples: [] }
      item.count++
      if (item.examples.length < 5) item.examples.push(`${entry.source.kind} ${entry.source.sourceId}`)
    }
  }
  const boards = records.filter(record => record.kind === 'boards').map(record => {
    const { name, isPrivate } = asObject(record.payload)
    return { name, visibility: isPrivate ? 'internal' : 'public', posts: records.filter(post => { if (post.kind !== 'posts') return false; const { board, _boardId } = asObject(post.payload); return (_boardId ?? (board && typeof board === 'object' && !Array.isArray(board) ? board.id : board)) === record.sourceId }).length }
  })
  const unresolved = source.diagnostics.filter(item => item.code === 'UNRESOLVED_REFERENCE').map(item => ({ kind: item.kind, sourceId: item.sourceId, field: item.field, target: item.message }))
  const incomplete = source.diagnostics.filter(item => item.code === 'PARTIAL_HISTORY').map(item => item.message), tooMany = records.length > importBounds.records
  return {
    ready: !refused.length && !unresolved.length && !differing.length && !incomplete.length && !tooMany,
    files: input.files.length, records: kinds, boards, incomplete,
    ...(tooMany ? { limit: `Saved history including derived contributors has ${records.length} records; the limit is ${importBounds.records}.` } : {}),
    refused: refused.map(entry => ({ kind: entry.source.kind, sourceId: entry.source.sourceId, reason: entry.rejection })), unresolved, differing, duplicates,
    notes, ...details.finish(),
  }
}
