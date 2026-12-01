import { Buffer } from 'node:buffer'
import { canonicalJson, sha256 } from '../../../../base/modules/import-kit/src/provenance/identity'
import { parseJson } from '../../../../base/modules/import-kit/src/readers/json'
import { limitsFor, RecordCollector, safeValue } from '../../../../base/modules/import-kit/src/readers/records'
import type { Json, ParsedRecord, SourceBundle } from '../../../../base/modules/import-kit/src/types'
import { parseFeedbackCsv } from './csv'
import { FeedbackSourceError } from './ideas'
import { asObject, reference } from './mapping-support'
import type { SavedFeedbackInput } from './types'
import { importBounds } from './types'

type File = SavedFeedbackInput['files'][number]
type Fields = Record<string, Json>
const retained = 'Retained in the private original; not mapped to product behavior.'
const sourceId = (value: Json | undefined): string => reference(typeof value === 'number' && Number.isSafeInteger(value) ? String(value) : value)
const optionalId = (value: Json | undefined): string | null => value === undefined || value === null || value === '' ? null : sourceId(value)
const fields = (value: Json | undefined): Fields => value && typeof value === 'object' && !Array.isArray(value) ? value : {}

function exportRows(file: File, original: Buffer, collector: RecordCollector): { rows: Json[]; pointer: (index: number) => string } {
  const text = new TextDecoder('utf-8', { fatal: true }).decode(original)
  const indexPointer = (index: number) => '/' + index
  if (file.version === 'productboard-csv') return { rows: parseFeedbackCsv(text), pointer: indexPointer }
  const value = parseJson(text, { artifact: file.name })
  safeValue(value)
  if (Array.isArray(value)) return { rows: value, pointer: indexPointer }
  const envelope = asObject(value)
  if (!Object.hasOwn(envelope, 'data')) throw new Error('Expected a saved API response with a data collection or record.')
  const omitted = Object.keys(envelope).filter(key => key !== 'data')
  if (omitted.length) collector.add([{
    kind: 'productboard-response', sourceId: file.name,
    payload: { omissions: omitted.map(field => ({ field, reason: retained })) },
  }], { artifact: file.name, pointer: 'penny:generated:envelope' }, sha256(original))
  if (fields(envelope.links).next || envelope.pageCursor || envelope.hasMore === true) {
    collector.bundle.diagnostics.push({
      severity: 'warning', code: 'PARTIAL_HISTORY',
      message: 'This Productboard response declares more pages. Include the saved pages for complete history.',
      location: { artifact: file.name },
    })
  }
  return Array.isArray(envelope.data)
    ? { rows: envelope.data, pointer: index => '/data/' + index }
    : { rows: [envelope.data], pointer: () => '/data' }
}

function csvKind(file: File, row: Fields): string {
  if (file.kind !== 'productboard-hierarchy') return file.kind
  const type = String(row.type ?? row.Type ?? '').trim().toLowerCase()
  if (type === 'product' || type === 'component' || type === 'feature') return 'productboard-' + type + 's'
  if (type === 'subfeature' || type === 'sub-feature') return 'productboard-unsupported'
  throw new Error('Hierarchy CSV needs a Type column with Product, Component, Feature or Subfeature.')
}

function normalize(file: File, row: Fields, pointer: string): ParsedRecord[] {
  const csv = file.version === 'productboard-csv'
  const used = new Set<string>()
  const nested: string[][] = []
  const pick = (...keys: string[]): Json | undefined => {
    const key = keys.find(key => row[key] !== undefined && row[key] !== '' && row[key] !== null)
      ?? keys.find(key => Object.hasOwn(row, key))
    if (key === undefined) return undefined
    used.add(key)
    return row[key]
  }
  const relation = (key: string, ...types: string[]): Json | undefined => {
    const value = row[key]
    if (value === undefined || value === null || typeof value === 'string' || typeof value === 'number') return pick(key)
    const parent = asObject(value)
    if (types.length && typeof parent.type === 'string' && !types.includes(parent.type)) return undefined
    const type = types.find(type => parent[type] !== undefined)
    const parentFields = type ? asObject(parent[type]) : parent
    if (parentFields.id === undefined) return undefined
    nested.push(type ? [key, type, 'id'] : [key, 'id'])
    if (types.length && typeof parent.type === 'string') nested.push([key, 'type'])
    return parentFields.id
  }
  const kind = csv ? csvKind(file, row) : file.kind
  const id = sourceId(pick(...(csv ? ['uuid', 'UUID', 'id', 'ID'] : ['id'])))
  if (file.kind === 'productboard-hierarchy') pick('type', 'Type')
  const created = pick(...(csv ? ['created_at', 'Created at', 'Created At', 'Created'] : ['createdAt', 'created_at']))
  const updated = pick(...(csv ? ['last_updated_at', 'updated_at', 'Updated at', 'Updated At', 'Updated'] : ['updatedAt', 'updated_at']))
  const name = () => pick(...(csv ? ['name', 'Name', 'title', 'Title'] : ['name', 'title']))
  const description = () => pick(...(csv ? ['description', 'Description'] : ['description']))
  const omissions: { field: string; reason: string }[] = []
  const omit = (field: string, reason = retained) => omissions.push({ field, reason })
  const linked: ParsedRecord[] = []
  const payload: Fields = { created: created ?? null, updated: updated ?? null }
  switch (kind) {
    case 'productboard-products':
      payload.name = name() ?? null
      break
    case 'productboard-components':
      payload.name = name() ?? null
      payload.parentId = optionalId(csv ? pick('product_id', 'parent_id', 'Parent ID', 'Product ID') : relation('parent', 'product') ?? relation('product'))
      break
    case 'productboard-features': {
      payload.name = name() ?? null
      payload.description = description() ?? null
      payload.parentId = optionalId(csv ? pick('component_id', 'parent_id', 'Parent ID', 'Component ID') : relation('parent', 'component') ?? relation('component'))
      const status = csv ? pick('status', 'Status') : row.status
      if (!csv && typeof status === 'object' && status !== null && !Array.isArray(status)) {
        if (typeof status.name === 'string') nested.push(['status', 'name'])
        payload.status = status.name ?? null
        payload.statusField = 'status.name'
      } else {
        if (!csv) pick('status')
        payload.status = status ?? null
        payload.statusField = csv && !used.has('status') ? 'Status' : 'status'
      }
      break
    }
    case 'productboard-users':
      payload.name = name() ?? null
      break
    case 'productboard-notes': {
      payload.title = pick(...(csv ? ['note_title', 'title', 'Title'] : ['title', 'name'])) ?? null
      payload.content = pick(...(csv ? ['note_text', 'content', 'Content'] : ['content'])) ?? null
      payload.userId = optionalId(csv ? pick('user_id') : relation('user'))
      const link = (feature: Json, pointer: string) => {
        const featureId = sourceId(fields(feature).id ?? feature)
        linked.push({ kind: 'productboard-note-links', sourceId: canonicalJson([id, featureId]), pointer, payload: { noteId: id, featureId, created: created ?? null } })
      }
      if (csv) {
        const feature = pick('feature_id')
        if (feature) link(feature, pointer + '/feature_id')
      } else if (row.features !== undefined && row.features !== null) {
        if (!Array.isArray(row.features)) throw new Error('Note features must be an array.')
        used.add('features')
        for (const [index, feature] of row.features.entries()) {
          const value = fields(feature)
          link(value.feature ?? feature, pointer + '/features/' + index)
          for (const field of Object.keys(value)) {
            if (field === 'feature') for (const key of Object.keys(fields(value.feature)).filter(key => key !== 'id')) omit('features[].feature.' + key)
            else if (field !== 'id' || value.feature != null) omit('features[].' + field)
          }
        }
      }
      break
    }
    case 'productboard-cards':
      payload.name = name() ?? null
      payload.description = description() ?? null
      payload.featureId = optionalId(csv ? pick('feature_id', 'Feature ID') : relation('feature') ?? pick('featureId'))
      break
    case 'productboard-votes': {
      payload.cardId = optionalId(csv ? pick('card_id', 'Card ID') : relation('card') ?? pick('cardId'))
      payload.userId = optionalId(csv ? pick('user_id', 'User ID') : relation('user') ?? pick('userId'))
      const importance = pick('importance', 'Importance')
      if (importance !== undefined && importance !== '') payload.importance = importance
      break
    }
    case 'productboard-unsupported':
      return [{
        kind, sourceId: id,
        payload: { omissions: Object.keys(row).map(field => ({ field, reason: 'Penny has no subfeature level. The original row is retained.' })) },
      }]
    default:
      throw new Error('Choose a Productboard export type.')
  }
  // Productboard's exports can use either the UUID or a numeric ID for a
  // hierarchy reference. Match the alternate only when both were supplied.
  if (csv && ['productboard-products', 'productboard-components', 'productboard-features'].includes(kind)
      && (used.has('uuid') || used.has('UUID'))) payload.alternateId = optionalId(pick('id', 'ID'))

  // Keep actual JSON keys separate from the dotted labels displayed on receipts.
  const listOmissions = (value: Fields, paths: string[][], prefix = ''): void => {
    for (const [key, item] of Object.entries(value)) {
      if (value === row && used.has(key)) continue
      const matching = paths.filter(path => path[0] === key)
      if (matching.some(path => path.length === 1)) continue
      if (matching.length) listOmissions(asObject(item), matching.map(path => path.slice(1)), prefix + key + '.')
      else omit(prefix + key)
    }
  }
  listOmissions(row, nested)
  payload.omissions = omissions
  return [{ kind, sourceId: id, payload }, ...linked]
}

export function readProductboardFile(file: File, original: Buffer, namespace: string): SourceBundle {
  const collector = new RecordCollector(namespace, limitsFor({
    maxBytes: importBounds.sourceBytes, maxRecords: importBounds.records, maxRecordBytes: importBounds.recordBytes,
  }))
  const hash = sha256(original)
  const notes = new Map<string, string>()
  try {
    const { rows, pointer } = exportRows(file, original, collector)
    for (const [index, value] of rows.entries()) {
      const at = { artifact: file.name, row: index + 1, pointer: pointer(index) }
      const raw = safeValue(value, [], at)
      if (Buffer.byteLength(raw) > importBounds.recordBytes) throw new Error('The source record exceeds the saved-file row limit.')
      const records = normalize(file, asObject(value), at.pointer)
      // The linked-feedback CSV repeats the same note once per feature.
      // Keep one evidence item and give each relationship independent custody.
      const first = records[0]
      if (file.version === 'productboard-csv' && first.kind === 'productboard-notes') {
        const signature = canonicalJson(first.payload)
        const prior = notes.get(first.sourceId)
        if (prior !== undefined && prior !== signature) throw new Error('Repeated feedback rows disagree about the same note.')
        notes.set(first.sourceId, signature)
        if (prior !== undefined) {
          // Keep the physical CSV row in the receipt. Streaming plans require
          // distinct source identities, while only the first row owns the note.
          records[0] = {
            kind: 'productboard-repeated-note',
            sourceId: canonicalJson([file.name, at.row]),
            payload: { omissions: asObject(first.payload).omissions },
          }
        }
      }
      collector.add(records, at, hash)
    }
  } catch (error) {
    const message = error instanceof Error && !('code' in error) ? error.message : 'Check the format, file limits and credential-free contents.'
    throw new FeedbackSourceError('Productboard file ' + file.name + ' could not be read. ' + message, [])
  }
  collector.bundle.artifacts.push({ name: file.name, sha256: hash, size: original.byteLength, original: { status: 'available', base64: file.base64 } })
  return collector.bundle
}
