import { useEffect, useState } from 'react'
import { fieldClass } from '../../auth/client-mutations'
import { fieldLabelClass, fileInputClass, textLinkClass } from '@/core/ui/app/classes'
import type { ProductboardKind, productboardVersions } from '../productboard-format'
import { importBounds, type SavedFeedbackInput } from '../types'
import { base64, safeName } from './source-model'

const csvGroups = [
  ['productboard-hierarchy', 'Hierarchy CSV'],
  ['productboard-notes', 'Linked feedback CSV'],
  ['productboard-users', 'Contributors CSV'],
] as const
const apiGroups = [
  ['productboard-products', 'Products responses'],
  ['productboard-components', 'Components responses'],
  ['productboard-features', 'Features responses'],
  ['productboard-notes', 'Notes responses'],
  ['productboard-users', 'Users responses'],
] as const
const portalGroups = [
  ['productboard-cards', 'Portal cards supplement'],
  ['productboard-votes', 'Portal votes supplement'],
] as const

export function ProductboardFiles({ version, disabled, onSource }: {
  version: typeof productboardVersions[number]
  disabled: boolean
  onSource: (source: SavedFeedbackInput | null) => void
}) {
  const [workspace, setWorkspace] = useState('')
  const [missingDate, setMissingDate] = useState('')
  const [files, setFiles] = useState<Partial<Record<ProductboardKind, File[]>>>({})
  const [error, setError] = useState('')
  const csv = version === 'productboard-csv'
  const selected = Object.entries(files).flatMap(([kind, entries]) => entries.map(file => ({ kind: kind as ProductboardKind, file })))
  const duplicateNames = new Set(selected.map(({ file }) => safeName(file.name))).size !== selected.length
  const overLimit = selected.length > 30 || selected.some(({ file }) => file.size > importBounds.bytes)
    || selected.reduce((total, { file }) => total + file.size, 0) > importBounds.sourceBytes
  const fileProblem = duplicateNames ? 'Each saved file needs a distinct filename.'
    : overLimit ? 'Choose up to 30 files within the saved-feedback size limits.' : ''
  useEffect(() => {
    const namespace = workspace.trim().toLowerCase()
    if (!/^[a-z0-9][a-z0-9_.-]{0,66}$/.test(namespace)) return
    const selected = Object.entries(files).flatMap(([kind, entries]) => entries.map(file => ({ kind: kind as ProductboardKind, file })))
    if (!selected.length) return
    if (fileProblem) return
    let current = true
    void Promise.all(selected.map(async ({ file, kind }) => ({
      kind, name: safeName(file.name), version: /\.csv$/i.test(file.name) ? 'productboard-csv' as const : 'productboard-api-v1' as const,
      base64: base64(new Uint8Array(await file.arrayBuffer())),
    }))).then(files => {
      if (current) onSource({
        namespace: 'productboard.' + namespace, files, statuses: {},
        ...(missingDate ? { productboardDate: missingDate } : {}),
      })
    }, () => { if (current) setError('One of the saved files could not be read.') })
    return () => { current = false }
  }, [workspace, files, fileProblem, missingDate, onSource])

  function invalidate() {
    onSource(null)
    setError('')
  }
  return <div className="space-y-4">
    <p className="text-sm leading-6 text-penny-muted">Penny puts the imported requests on a private board. See the <a className={textLinkClass} href="/docs/data#productboard-saved-files">Productboard file and column guide</a>.</p>
    <label className={fieldLabelClass}>Productboard workspace name
      <input className={fieldClass} value={workspace} maxLength={67} pattern="[A-Za-z0-9][A-Za-z0-9_.\x2D]*" required disabled={disabled}
        onChange={event => { invalidate(); setWorkspace(event.target.value) }}/>
    </label>
    <label className={fieldLabelClass}>Date for records without a creation date (optional)
      <input className={fieldClass} type="date" value={missingDate} disabled={disabled}
        onChange={event => { invalidate(); setMissingDate(event.target.value) }}/>
    </label>
    <div className="grid min-w-0 gap-4 sm:grid-cols-2">
      {[...(csv ? csvGroups : apiGroups), ...portalGroups].map(([kind, label]) => <label key={kind} className={fieldLabelClass}>{label}
        <input className={`${fieldClass} ${fileInputClass} min-w-0`} type="file" accept={csv ? '.csv,text/csv' : '.json,application/json'}
          multiple={!csv} disabled={disabled} onChange={event => {
            invalidate()
            const chosen = Array.from(event.currentTarget.files ?? [])
            setFiles(previous => ({ ...previous, [kind]: chosen }))
          }}/>
      </label>)}
    </div>
    {error || fileProblem ? <p role="alert" className="text-sm font-semibold text-penny-danger">{error || fileProblem}</p> : null}
  </div>
}
