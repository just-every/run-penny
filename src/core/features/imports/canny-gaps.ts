import type { Json, SourceRecord } from '../../../../base/modules/import-kit/src/types.ts'
import type { NativeImportValue } from './types'
import { asObject, nativeRow, sourceText, sourceTime } from './mapping-support'

/** What a real Canny account leaves blank. Each gap keeps the record, uses only
 * wording the source supplied, and says so on that record's receipt line. */
export type SourceGap = { field: string; reason: string }

const blank = (value: Json | undefined) => typeof value === 'string' && !value.trim()
const images = (value: Json | undefined) => Array.isArray(value) ? value.filter((url): url is string => typeof url === 'string' && Boolean(url.trim())) : []

export function postDetails(payload: Record<string, Json>, title: string, gaps: SourceGap[]): string {
 if (payload._format === undefined && blank(payload.details)) {
  gaps.push({ field: 'details', reason: 'Empty in the source. The title is the only wording, so it is used as the detail too.' })
  return title
 }
 return sourceText(payload.details ?? payload['Post Detail'], 'post detail')
}

const months = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december']
/** Canny writes "February 2020". Any other form stays in the original and is named. */
export function postEta(payload: Record<string, Json>, gaps: SourceGap[]): string | null {
 if (payload.eta === null || payload.eta === undefined || blank(payload.eta)) return null
 const [, name, year] = typeof payload.eta === 'string' ? /^([A-Za-z]+) (\d{4})$/.exec(payload.eta.trim()) ?? [] : []
 const month = months.indexOf(String(name).toLowerCase()) + 1
 if (month) return `${year}-${String(month).padStart(2, '0')}`
 gaps.push({ field: 'eta', reason: 'Not a month and year. Retained in the private original; no date is guessed.' })
 return null
}

export function commentBody(payload: Record<string, Json>, gaps: SourceGap[]): string {
 const urls = images(payload.imageURLs)
 if (blank(payload.value) && urls.length) {
  gaps.push({ field: 'value', reason: 'The comment holds only images. Their source links are its wording; the image files stay with the source product.' })
  return sourceText(urls.join('\n'), 'comment body')
 }
 return sourceText(payload.value, 'comment body')
}

/** A merged-away post that survives only as a summary: exact wording and date,
 * unknown author, linked as evidence to the request it was merged into. */
export function mergedSummaryRows(input: { record: SourceRecord; summary: Record<string, Json>; target: string; evidence: string; version: string; actor: string; namespace: string }): NativeImportValue['rows'] {
 const { record, summary, target, evidence, version, actor, namespace } = input
 const title = sourceText(summary.title, 'merged post title', 500), created = sourceTime(summary.created), time = { created_at: created, updated_at: created }
 const wording = blank(summary.details) || summary.details === undefined ? title : title + '\n\n' + sourceText(summary.details, 'merged post detail')
 return [
  nativeRow('evidence_items', { id: evidence, source_type: 'free_text', source_label: record.location.artifact + ' · ' + namespace + ' · ' + sourceText(asObject(record.payload).sourcePostId, 'merged post', 4096) + ' (merged in the source)', requester_id: null, recorded_by_operator_id: actor, observed_at: created, review_state: 'unreviewed', ...time }),
  nativeRow('evidence_versions', { id: version, evidence_id: evidence, version_number: 1, wording, edited_by_operator_id: actor, ...time }),
  // The link is rebuilt from its contribution whenever the request gets a vote or a comment.
  nativeRow('request_evidence_contributions', { request_id: target, evidence_id: evidence, created_at: created }),
  nativeRow('request_evidence_links', { request_id: target, evidence_id: evidence, created_at: created, stance: 'supporting' }),
 ]
}
