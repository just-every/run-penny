import { useState } from 'react'
import { fieldClass } from '@/core/features/auth/client-mutations'
import { disclosureSummaryClass, fieldLabelClass, primaryButtonClass } from '@/core/ui/app/classes'
import { useOperatorResource } from '@/core/app/ui/operator-resource'
import { useHydrated } from '@/core/app/ui/hydrated'
import { operatorMutation } from './operator-client'
import type { ModerationMode } from '../moderation-policy'

const modes: Record<ModerationMode, string> = {
  hold: 'Review all feedback',
  auto_publish: 'Auto-publish verified feedback',
  require_screening: 'Auto-publish only after screening',
}

export function BoardModerationSettings({ slug }: { slug: string }) {
  const path = `/api/operator/boards/${slug}/moderation`
  const [resource, refresh] = useOperatorResource<{ mode: ModerationMode; canConfigure: boolean }>(path)
  const [busy, setBusy] = useState(false), [message, setMessage] = useState('')
  const hydrated = useHydrated()
  if (!hydrated) return null
  return <details className="mt-5 border-t border-penny-line">
    <summary className={disclosureSummaryClass}>Feedback moderation</summary>
    {resource.kind === 'ready' ? <form className="space-y-3" onSubmit={async event => {
      event.preventDefault()
      const mode = new FormData(event.currentTarget).get('mode')
      setBusy(true)
      setMessage('')
      try {
        await operatorMutation(path, { mode }, 'PUT')
        refresh()
        setMessage('Feedback moderation saved.')
      } catch (error) {
        setMessage(error instanceof Error ? error.message : 'Could not save feedback moderation.')
      } finally {
        setBusy(false)
      }
    }}>
      <label className={fieldLabelClass}>Moderation policy
        <select name="mode" key={resource.data.mode} defaultValue={resource.data.mode} disabled={!resource.data.canConfigure || busy} className={fieldClass}>
          {Object.entries(modes).map(([mode, label]) => <option key={mode} value={mode}>{label}</option>)}
        </select>
      </label>
      <p className="text-sm text-penny-muted">When screening is unavailable, auto-published feedback is marked for operators. Choose screening required to hold it for review instead.</p>
      {resource.data.canConfigure ? <button className={primaryButtonClass} disabled={busy}>Save moderation policy</button> : null}
    </form> : <p className="text-sm text-penny-muted">{resource.kind === 'error' ? 'Could not load feedback moderation.' : 'Loading feedback moderation…'}</p>}
    <p role="status" className="mt-2 text-sm text-penny-ink empty:hidden">{message}</p>
  </details>
}
