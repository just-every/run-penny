import { useState, type FormEvent } from 'react'
import { fieldClass } from '@/core/features/auth/client-mutations'
import { fieldLabelClass, secondaryButtonClass } from '@/core/ui/app/classes'
import type { RequestContext } from '../request-context-read'
import { subformClass } from './form-classes'

export function RequestPublicationControls({ slug, publication, act }: {
  slug: string
  publication: RequestContext['publication']
  act: (path: string, body: unknown) => Promise<unknown>
}) {
  const [busy, setBusy] = useState(false)
  const base = `/api/operator/requests/${slug}`
  async function submit(action: string, body: unknown) {
    setBusy(true)
    try { await act(`${base}/${action}`, body) } finally { setBusy(false) }
  }
  function remove(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    void submit('remove', { reason: new FormData(event.currentTarget).get('reason') })
  }

  if (publication.canRemove) return (
    <form className={`${subformClass} space-y-3`} aria-label="Remove published feedback" onSubmit={remove}>
      <label className={fieldLabelClass}>Removal reason<textarea name="reason" required maxLength={2000} rows={2} className={fieldClass} /></label>
      <p className="text-sm text-penny-muted">The author can see this reason. To combine duplicate feedback, use the merge controls below.</p>
      <button className={secondaryButtonClass} disabled={busy}>Remove from portal</button>
    </form>
  )
  if (!publication.removalReason) return null
  return (
    <section className={`${subformClass} space-y-3`} aria-label="Removed feedback">
      <div className="break-words text-sm text-penny-ink">
        <p className="font-semibold">Removal reason</p>
        <p className="whitespace-pre-wrap">{publication.removalReason}</p>
      </div>
      <button type="button" className={secondaryButtonClass} disabled={busy} onClick={() => void submit('restore', {})}>Restore to portal</button>
      {publication.canDelete ? (
        <form className="space-y-3 border-t border-penny-line pt-3" onSubmit={event => {
          event.preventDefault()
          void submit('delete', { confirm: new FormData(event.currentTarget).has('confirm') })
        }}>
          <label className="flex min-h-11 items-center gap-2 text-sm text-penny-ink">
            <input name="confirm" type="checkbox" required className="size-4" />
            Permanently erase the request wording, discussion, votes and follows. Keep the evidence.
          </label>
          <button className={secondaryButtonClass} disabled={busy}>Permanently delete request</button>
        </form>
      ) : null}
    </section>
  )
}
