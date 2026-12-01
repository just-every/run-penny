import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react'
import { OperatorCard } from '@/core/app/ui/operator-primitives'
import { useOperatorResource } from '@/core/app/ui/operator-resource'
import { fieldClass } from '@/core/features/auth/client-mutations'
import { operatorMutation } from '@/core/features/requests/ui/operator-client'
import { disclosureSummaryClass, fieldLabelClass, primaryButtonClass, secondaryButtonClass } from '@/core/ui/app/classes'
import { EVIDENCE_BATCH_LIMIT, evidenceBatchPath, type EvidenceBatchInput, type EvidenceBatchPreview, type EvidenceBatchResult, type EvidenceBatchUndo } from '../evidence-batch-types'

interface EvidenceSelection { id: string; wording: string }
interface Options {
  tags: { id: string; name: string }[]
  operators: { id: string; displayName: string }[]
}
interface SelectionControls {
  enabled: boolean
  disabled: boolean
  selected: ReadonlyMap<string, string>
  label: (item: EvidenceSelection) => string
  toggle: (item: EvidenceSelection) => void
  ownerRevision: string
}

function evidenceSelectionLabel(item: EvidenceSelection) {
  return item.wording.length > 100 ? item.wording.slice(0, 100).trimEnd() + '…' : item.wording || 'Screenshot capture'
}

export function EvidenceBulk({ items, refresh, children }: {
  items: readonly EvidenceSelection[]
  refresh: () => void
  children: (controls: SelectionControls) => ReactNode
}) {
  const [options, retry] = useOperatorResource<Options>(evidenceBatchPath + '/options')
  const [selected, setSelected] = useState<ReadonlyMap<string, string>>(new Map())
  const [tagId, setTagId] = useState('')
  const [operatorId, setOperatorId] = useState('')
  const [preview, setPreview] = useState<EvidenceBatchPreview | null>(null)
  const [batch, setBatch] = useState<EvidenceBatchResult | null>(null)
  const [undo, setUndo] = useState<EvidenceBatchUndo | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const receipt = useRef<HTMLParagraphElement>(null)
  const onPage = items.filter(item => selected.has(item.id)).length
  const eligible = preview?.items.filter(item => item.canTag || item.canAssign).length ?? 0
  const ownerRevision = batch ? batch.id + (undo ? '-undone' : '') : ''

  useEffect(() => {
    if (batch) receipt.current?.focus()
  }, [batch, undo])

  function updateSelection(next: Map<string, string>) {
    setSelected(next)
    setPreview(null)
    setError('')
  }
  function toggle(item: EvidenceSelection) {
    const next = new Map(selected)
    if (!next.delete(item.id) && next.size < EVIDENCE_BATCH_LIMIT) next.set(item.id, evidenceSelectionLabel(item))
    updateSelection(next)
  }
  function selectPage(include: boolean) {
    const next = new Map(selected)
    for (const item of items) {
      if (include) next.set(item.id, evidenceSelectionLabel(item))
      else next.delete(item.id)
    }
    updateSelection(next)
  }
  function input(): EvidenceBatchInput {
    return {
      evidenceIds: [...selected.keys()],
      ...(tagId ? { tagId } : {}),
      ...(operatorId ? { operatorId: operatorId === 'unassigned' ? null : operatorId } : {}),
    }
  }
  async function run(action: () => Promise<void>, failure: string) {
    setBusy(true)
    setError('')
    try { await action() }
    catch (cause) { setError(cause instanceof Error ? cause.message : failure) }
    finally { setBusy(false) }
  }
  function previewBatch(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (busy || !selected.size || (!tagId && !operatorId)) return
    void run(async () => {
      setPreview(await operatorMutation(evidenceBatchPath + '/preview', input()) as EvidenceBatchPreview)
    }, 'Could not preview this batch.')
  }
  function applyBatch() {
    if (busy || !preview || !eligible) return
    void run(async () => {
      setBatch(await operatorMutation(evidenceBatchPath, { ...input(), id: preview.id, revision: preview.revision }) as EvidenceBatchResult)
      setUndo(null)
      updateSelection(new Map())
      refresh()
    }, 'Could not apply this batch.')
  }
  function undoBatch() {
    if (busy || !batch || undo) return
    void run(async () => {
      setUndo(await operatorMutation(`${evidenceBatchPath}/${batch.id}/undo`, {}) as EvidenceBatchUndo)
      setPreview(null)
      refresh()
    }, 'Could not undo this batch.')
  }

  return <>
    <OperatorCard as="section" aria-label="Bulk evidence actions" className="my-6 p-5 sm:p-6">
      <h2 className="text-xl font-bold text-penny-ink">Bulk evidence actions</h2>
      {options.kind === 'loading' ? <p role="status" className="mt-3">Loading bulk actions…</p> : null}
      {options.kind !== 'loading' && options.kind !== 'ready' ? <div className="mt-3">
        <p role="alert">Could not load bulk actions. Retry or sign in again.</p>
        <button type="button" className={secondaryButtonClass} onClick={retry}>Retry bulk actions</button>
      </div> : null}
      {options.kind === 'ready' ? <>
        <p className="mt-2 text-sm text-penny-muted">Select up to {EVIDENCE_BATCH_LIMIT} items across inbox pages.</p>
        <p role="status" className="mt-3 font-semibold">{selected.size} selected · {onPage} on this page</p>
        <div className="mt-3 flex flex-wrap gap-3">
          <button type="button" className={secondaryButtonClass} disabled={busy || onPage === items.length || selected.size + items.length - onPage > EVIDENCE_BATCH_LIMIT} onClick={() => selectPage(true)}>Select current page</button>
          <button type="button" className={secondaryButtonClass} disabled={busy || !onPage} onClick={() => selectPage(false)}>Clear current page</button>
          <button type="button" className={secondaryButtonClass} disabled={busy || !selected.size} onClick={() => updateSelection(new Map())}>Clear all selected</button>
        </div>
        <form aria-label="Preview bulk evidence changes" onSubmit={previewBatch} className="mt-5 space-y-4 border-t border-penny-line pt-5">
          <fieldset disabled={busy} className="grid min-w-0 gap-4 sm:grid-cols-2">
            <legend className="sr-only">Batch changes</legend>
            <label className={fieldLabelClass}>Add tag<select aria-label="Add tag" className={fieldClass} value={tagId} onChange={event => { setTagId(event.target.value); setPreview(null) }}>
              <option value="">Keep existing tags</option>
              {options.data.tags.map(tag => <option key={tag.id} value={tag.id}>{tag.name}</option>)}
            </select></label>
            <label className={fieldLabelClass}>Assign owner<select aria-label="Assign owner" className={fieldClass} value={operatorId} onChange={event => { setOperatorId(event.target.value); setPreview(null) }}>
              <option value="">Keep existing owners</option>
              <option value="unassigned">Unassigned</option>
              {options.data.operators.map(operator => <option key={operator.id} value={operator.id}>{operator.displayName}</option>)}
            </select></label>
          </fieldset>
          <button className={secondaryButtonClass} disabled={busy || !selected.size || (!tagId && !operatorId)}>Preview batch</button>
        </form>
      </> : null}
      {preview ? <div className="mt-5 space-y-3 border-t border-penny-line pt-5">
        <p role="status" className="font-semibold">{eligible} eligible · {preview.items.length - eligible} refused</p>
        {tagId ? <p>{preview.items.filter(item => item.canTag).length} can be tagged</p> : null}
        {operatorId ? <p>{preview.items.filter(item => item.canAssign).length} can be assigned</p> : null}
        <details>
          <summary className={disclosureSummaryClass}>View eligibility by item</summary>
          <ul tabIndex={0} aria-label="Evidence eligibility" className="mt-2 max-h-72 space-y-2 overflow-y-auto pl-5 text-sm">
            {preview.items.map(item => <li key={item.id} className="list-disc break-words">
              {selected.get(item.id)}
              <span className="block text-penny-muted">{[
                tagId && (item.canTag ? 'Tag eligible' : 'Tag refused'),
                operatorId && (item.canAssign ? 'Assignment eligible' : 'Assignment refused'),
              ].filter(Boolean).join(' · ')}</span>
            </li>)}
          </ul>
        </details>
        <button type="button" className={primaryButtonClass} disabled={busy || !eligible} onClick={applyBatch}>Apply batch</button>
      </div> : null}
      {batch ? <div className="mt-5 space-y-3 border-t border-penny-line pt-5">
        <p role="status" ref={undo ? undefined : receipt} tabIndex={-1} className="font-semibold">Batch changed {batch.changed} of {batch.selected} selected evidence items.</p>
        {undo ? <p role="status" ref={receipt} tabIndex={-1}>Undo complete. {undo.restored} restored · {undo.skipped} skipped.</p> : batch.changed > 0 ? <>
          <button type="button" className={secondaryButtonClass} disabled={busy} onClick={undoBatch}>Undo batch</button>
          <p className="text-sm text-penny-muted">Undo skips items whose triage state changed after this batch.</p>
        </> : null}
      </div> : null}
      {error ? <p role="alert" className="mt-3 text-sm text-penny-danger">{error}</p> : null}
    </OperatorCard>
    {children({ enabled: options.kind === 'ready', disabled: busy, selected, label: evidenceSelectionLabel, toggle, ownerRevision })}
  </>
}
