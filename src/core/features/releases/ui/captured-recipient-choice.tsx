import { useEffect, useRef, useState } from 'react'
import { useOperatorResource } from '@/core/app/ui/operator-resource'
import { OperatorSessionExpired } from '@/core/app/ui/operator-resource-state'
import { choicePillClass, textLinkClass } from '@/core/ui/app/classes'
import type { CapturedRecipientPreview } from '../recipient-preview'

export function CapturedRecipientChoice({ path, revision, disabled }: {
  readonly path: string
  readonly revision: unknown
  readonly disabled: boolean
}) {
  const [opened, setOpened] = useState(false)
  const [preview, reload, request] = useOperatorResource<CapturedRecipientPreview>(opened ? path : null)
  const previousRevision = useRef(revision)
  useEffect(() => {
    if (previousRevision.current !== revision) {
      previousRevision.current = revision
      if (opened) reload()
    }
  }, [revision, opened, reload])

  if (!opened) return <button type="button" disabled={disabled} className={`${textLinkClass} block min-h-11`} onClick={() => setOpened(true)}>Preview captured contacts</button>
  if (request.pending) return <p role="status">Loading captured contacts…</p>
  if (preview.kind === 'session_expired') return <OperatorSessionExpired />
  return <div className="min-w-0 space-y-2">
    {preview.kind === 'ready' ? <>
      {preview.data.available ? <>
        <p>{preview.data.emails.length} additional recipient{preview.data.emails.length === 1 ? '' : 's'}. This choice applies when you select Publish release.</p>
        {preview.data.emails.length ? <ul tabIndex={0} aria-label="Additional release recipients" className="max-h-40 list-inside list-disc overflow-y-auto px-1 [overflow-wrap:anywhere]">
          {preview.data.emails.map(email => <li key={email}>{email}</li>)}
        </ul> : null}
        <label className={choicePillClass}>
          <input key={preview.data.token} type="checkbox" name="capturedRecipientPreview" value={preview.data.token ?? ''} disabled={disabled || !preview.data.emails.length} className="shrink-0 accent-penny-copper" />
          Also email people linked through captured evidence
        </label>
      </> : <p>{preview.data.reason}</p>}
    </> : <p role="alert">{preview.kind === 'error' && preview.message ? preview.message : 'Captured contacts could not be loaded.'}</p>}
    <button type="button" disabled={disabled} className={`${textLinkClass} min-h-11`} onClick={reload}>Refresh captured contacts</button>
  </div>
}
