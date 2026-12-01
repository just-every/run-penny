import type { ImportMapping, Json, SourceRecord, TargetEffect } from '../../../../base/modules/import-kit/src/types'
import { asObject, nativeRow, sourceText, sourceTime, stableFeedbackId } from './mapping-support'
import type { FeedbackSource, NativeImportValue } from './types'

const levels = ['Not important', 'Nice-to-have', 'Important', 'Critical']
const rank: Record<string, number> = {
  'productboard-board': 0, 'productboard-products': 1, 'productboard-components': 2, 'productboard-users': 2,
  'productboard-features': 3, 'productboard-notes': 4, 'productboard-cards': 4,
  'productboard-note-links': 5, 'productboard-votes': 5,
}
const omitted = 'Retained in the private original; not mapped to product behavior.'

function voteImportance(value: Json): number | null {
  if (value === null) return null
  const label = String(value).trim().toLowerCase().replaceAll('-', ' ')
  const index = levels.findIndex(level => level.toLowerCase().replaceAll('-', ' ') === label)
  if (index >= 0) return index + 1
  if (/^[0-3]$/.test(label)) return Number(label) + 1
  throw new Error('Unknown Productboard portal vote importance. Use a default label or source score 0–3.')
}

export function productboardMapping(source: FeedbackSource, actor: string, version: string): ImportMapping {
  const id = (kind: string, key: string) => stableFeedbackId(source.options.namespace, 'productboard-' + kind, key)
  const records = new Map(source.records.map(record => [JSON.stringify([record.kind, record.sourceId]), record]))
  const aliases = new Map<string, Set<string>>()
  for (const record of source.records) {
    const alias = asObject(record.payload).alternateId
    if (typeof alias !== 'string' || !alias) continue
    const aliasKey = JSON.stringify([record.kind, alias])
    const keys = aliases.get(aliasKey) ?? new Set<string>()
    keys.add(record.sourceId)
    aliases.set(aliasKey, keys)
  }
  const relationships: Record<string, Record<string, string>> = {
    'productboard-components': { parentId: 'products' },
    'productboard-features': { parentId: 'components' },
    'productboard-notes': { userId: 'users' },
    'productboard-note-links': { noteId: 'notes', featureId: 'features' },
    'productboard-cards': { featureId: 'features' },
    'productboard-votes': { cardId: 'cards', userId: 'users' },
  }
  const recordKey = (record: SourceRecord) => JSON.stringify([record.kind, record.sourceId, record.payloadHash, record.artifactHash])
  const resolved = new Map<string, Record<string, string>>()
  const invalid = new Set<string>()
  const repeatedLinks = new Set<string>()
  const conflictingVotes = new Set<string>()
  const seenLinks = new Map<string, string>()
  const seenVotes = new Map<string, string>()
  for (const record of source.records) {
    const identity = recordKey(record), payload = asObject(record.payload), targets: Record<string, string> = {}
    for (const [field, kind] of Object.entries(relationships[record.kind] ?? {})) {
      if (record.kind === 'productboard-notes' && !payload.userId) continue
      const value = payload[field]
      const key = typeof value === 'string' ? value : null
      const referenceKey = JSON.stringify(['productboard-' + kind, key])
      const explicit = key !== null && records.has(referenceKey)
      const alternatives = aliases.get(referenceKey)
      const ambiguous = key !== null && alternatives && (alternatives.size > 1 || explicit && !alternatives.has(key))
      const target = ambiguous ? undefined : explicit ? key : alternatives?.values().next().value
      if (target) targets[field] = target
      else {
        invalid.add(identity)
        source.diagnostics.push({
          severity: 'error', code: 'UNRESOLVED_REFERENCE', kind: record.kind, sourceId: record.sourceId,
          field, message: key ? (ambiguous ? key + ' (ambiguous source ID)' : key) : '(missing source ID)',
        })
      }
    }
    resolved.set(identity, targets)
    if (invalid.has(identity)) continue
    if (record.kind === 'productboard-note-links') {
      const pair = JSON.stringify([targets.noteId, targets.featureId]), prior = seenLinks.get(pair)
      if (prior && prior !== record.sourceId) repeatedLinks.add(identity)
      else seenLinks.set(pair, record.sourceId)
    }
    if (record.kind === 'productboard-votes') {
      const pair = JSON.stringify([targets.cardId, targets.userId]), prior = seenVotes.get(pair)
      if (prior && prior !== record.sourceId) conflictingVotes.add(identity)
      else seenVotes.set(pair, record.sourceId)
    }
  }
  source.records.sort((a, b) => (rank[a.kind] ?? 6) - (rank[b.kind] ?? 6) || a.sourceId.localeCompare(b.sourceId))

  function map(record: SourceRecord): ReturnType<ImportMapping['map']> {
    const p = asObject(record.payload)
    const identity = recordKey(record)
    const kind = record.kind.slice('productboard-'.length), key = record.sourceId
    const unmapped = Array.isArray(p.omissions) ? [...p.omissions as { field: string; reason: string }[]] : []
    if (kind === 'response' || kind === 'unsupported' || kind === 'repeated-note') return { effects: [], unmapped }
    if (invalid.has(identity)) return { effects: [], rejection: 'Unresolved Productboard relationships; see the receipt.', unmapped }
    if (repeatedLinks.has(identity)) return { effects: [], unmapped: [...unmapped, { field: 'featureId', reason: 'A note already links to this feature through its other source ID.' }] }
    const hasCreationDate = p.created !== null && p.created !== ''
    if (!hasCreationDate && !source.options.productboardDate) throw new Error('This record has no creation date. Choose a date for undated records to preview it.')
    const created = sourceTime(hasCreationDate ? p.created : source.options.productboardDate + 'T00:00:00Z')
    if (!hasCreationDate && kind !== 'note-links') {
      unmapped.push({ field: 'creation date', reason: 'No source date was supplied. Penny uses the owner-selected date at midnight UTC.' })
    }
    const time = { created_at: created, updated_at: p.updated == null || p.updated === '' ? created : sourceTime(p.updated) }
    const target = id(kind, key)
    const board = id('board', 'workspace')
    const rows: NativeImportValue['rows'] = []
    const targets = resolved.get(identity)!
    const sourceLabel = record.location.artifact + ' · ' + source.options.namespace + ' · ' + key
    const evidenceRows = (evidenceId: string, wording: string, requesterId: string | null) => [
      nativeRow('evidence_items', {
        id: evidenceId, source_type: 'free_text', source_label: sourceLabel,
        requester_id: requesterId, recorded_by_operator_id: actor, observed_at: created, review_state: 'unreviewed', ...time,
      }),
      nativeRow('evidence_versions', {
        id: id(kind === 'notes' ? 'note-version' : kind + '-evidence-version', key), evidence_id: evidenceId,
        version_number: 1, wording, edited_by_operator_id: actor, ...time,
      }),
    ]
    const request = (requestId: string, featureId: string, state?: string) => {
      const title = sourceText(p.name, 'Productboard item name', 500)
      const description = p.description == null || p.description === '' ? '' : sourceText(p.description, 'Productboard description')
      const evidenceId = id(kind + '-evidence', key)
      rows.push(
        nativeRow('requests', {
          id: requestId, slug: 'feedback-' + requestId.toLowerCase(), board_id: board,
          title, description,
          moderation_state: 'awaiting_review', public_state: state ?? 'open', ...time,
        }),
        nativeRow('penny_feature_requests', { request_id: requestId, feature_id: featureId, created_at: created }),
        ...evidenceRows(evidenceId, description || title, null),
        nativeRow('request_evidence_contributions', { request_id: requestId, evidence_id: evidenceId, created_at: created }),
        nativeRow('request_evidence_links', { request_id: requestId, evidence_id: evidenceId, created_at: created, stance: 'supporting' }),
      )
    }
    switch (kind) {
      case 'board':
        rows.push(
          nativeRow('boards', { id: target, slug: 'import-' + target.toLowerCase(), name: 'Productboard feedback', visibility: 'internal', position: 0, ...time }),
          nativeRow('penny_vote_importance_settings', { board_id: target, enabled: 1, labels_json: JSON.stringify(levels), updated_at: created }),
        )
        break
      case 'products':
        rows.push(nativeRow('penny_products', { id: target, name: sourceText(p.name, 'product name', 160), ...time }))
        break
      case 'components':
        rows.push(nativeRow('penny_components', { id: target, product_id: id('products', targets.parentId), name: sourceText(p.name, 'component name', 160), ...time }))
        break
      case 'features': {
        rows.push(nativeRow('penny_features', { id: target, component_id: id('components', targets.parentId), name: sourceText(p.name, 'feature name', 160), ...time }))
        const state = typeof p.status === 'string' && Object.hasOwn(source.options.statuses, p.status) ? source.options.statuses[p.status] : undefined
        if (p.status !== null && p.status !== '' && !state) unmapped.push({ field: String(p.statusField), reason: 'No reviewed status mapping. The imported request starts open.' })
        request(id('feature-request', key), target, state)
        break
      }
      case 'users':
        rows.push(nativeRow('requesters', { id: target, display_name: sourceText(p.name, 'Productboard contributor name', 200), ...time }))
        break
      case 'notes': {
        const title = p.title ? sourceText(p.title, 'note title', 500) : ''
        const body = p.content ? sourceText(p.content, 'note content') : ''
        const wording = sourceText([title, body].filter(Boolean).join('\n\n'), 'note wording')
        if (!body) unmapped.push({ field: 'note content', reason: 'The export supplied no body. The evidence contains the supplied title.' })
        rows.push(...evidenceRows(target, wording, p.userId ? id('users', targets.userId) : null))
        break
      }
      case 'note-links': {
        const requestId = id('feature-request', targets.featureId)
        const evidenceId = id('notes', targets.noteId)
        rows.push(
          nativeRow('request_evidence_contributions', { request_id: requestId, evidence_id: evidenceId, created_at: created }),
          nativeRow('request_evidence_links', { request_id: requestId, evidence_id: evidenceId, created_at: created, stance: 'supporting' }),
        )
        break
      }
      case 'cards':
        request(target, id('features', targets.featureId))
        break
      case 'votes': {
        if (conflictingVotes.has(identity)) throw new Error('Multiple saved votes name the same card and person. Keep the one current source vote.')
        const requestId = id('cards', targets.cardId), requesterId = id('users', targets.userId)
        rows.push(nativeRow('request_vote_contributions', { request_id: requestId, requester_id: requesterId, ...time }))
        if (p.importance !== undefined) {
          try {
            rows.push(nativeRow('penny_vote_importance', { request_id: requestId, requester_id: requesterId, importance: voteImportance(p.importance), ...time }))
          } catch (error) {
            const reason = (error as Error).message
            return { effects: [], rejection: reason, unmapped: [...unmapped, { field: 'importance', reason }] }
          }
        }
        break
      }
      default:
        return { effects: [], unmapped: [{ field: 'type', reason: omitted }] }
    }
    const effect: TargetEffect = {
      targetKind: record.kind, targetId: target,
      value: { rows, provenance: { sourceId: key, artifactHash: record.artifactHash, payloadHash: record.payloadHash } } as unknown as Json,
    }
    return { effects: [effect], unmapped }
  }
  return {
    version,
    map(record) {
      try { return map(record) } catch (error) {
        const omissions = asObject(record.payload).omissions
        return { effects: [], rejection: (error as Error).message, unmapped: Array.isArray(omissions) ? omissions as { field: string; reason: string }[] : [] }
      }
    },
  }
}
