import { canonicalJson, sha256 } from '../../../../base/modules/import-kit/src/d1/index.ts'
import type { Json, SourceRecord } from '../../../../base/modules/import-kit/src/types.ts'
import type { SourceGap } from './canny-gaps'
import type { NativeImportValue } from './types'
import { asObject, nativeRow, reference, sourceText, sourceTime } from './mapping-support'

// Canny names each person's companies on the user object. Without the saved
// companies nothing says what a company pays, so no membership is made then.
const named = (user: SourceRecord) => { const { companies } = asObject(user.payload); return Array.isArray(companies) ? [...new Set(companies.map(reference))] : [] }

/** One record per person and company, apart from both. Companies can therefore be
 * added to a finished import without changing a person already in Penny, and
 * erasing that person removes only their own links. */
export function cannyMembershipRecords(users: Iterable<SourceRecord>, companies: ReadonlyMap<string, SourceRecord>): SourceRecord[] {
 if (!companies.size) return []
 return [...users].flatMap(user => named(user).filter(company => companies.has(company)).map(company => {
  const payload = { id: 'canny-membership:' + sha256(canonicalJson([user.sourceId, company])), user: user.sourceId, company, created: asObject(user.payload).created }
  return { ...user, kind: 'memberships', sourceId: payload.id, payload, payloadHash: sha256(canonicalJson(payload)), location: { ...user.location, pointer: 'penny:generated:' + (user.location.pointer ?? '') + '/companies' } }
 }))
}

/** The companies field of a person counts as read once companies were supplied. A company missing from them is named. */
export function readsCompanies(user: SourceRecord, companies: ReadonlyMap<string, SourceRecord>, gaps: SourceGap[]): boolean {
 if (!companies.size || !Array.isArray(asObject(user.payload).companies)) return false
 if (named(user).some(company => !companies.has(company))) gaps.push({ field: 'companies', reason: 'Names a company that is not in the saved companies. That link is not made.' })
 return true
}

/** The amount is what the source had recorded, in its own period. An absent one stays unknown and is never zero. */
export function companyRow(target: string, payload: Record<string, Json>, gaps: SourceGap[]): NativeImportValue['rows'][number] {
 const name = sourceText(payload.name, 'company name', 200), created = sourceTime(payload.created), spend = payload.monthlySpend
 const known = typeof spend === 'number' && spend >= 0 && Number.isSafeInteger(Math.round(spend * 100))
 if (!known) gaps.push({ field: 'monthlySpend', reason: 'No usable monthly spend in the source. Its revenue stays unknown, not zero.' })
 const words = name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 80) || 'account'
 return nativeRow('accounts', { id: target, slug: words + '-' + target.toLowerCase(), name, revenue_cents: known ? Math.round(spend * 100) : null, created_at: created, updated_at: created })
}
