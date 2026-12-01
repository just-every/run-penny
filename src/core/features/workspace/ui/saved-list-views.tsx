import { useRouter } from '@tanstack/react-router'
import { useState, type FormEvent } from 'react'
import { useHydrated } from '@/core/app/ui/hydrated'
import { useOperatorResource } from '@/core/app/ui/operator-resource'
import { fieldClass, postJson } from '@/core/features/auth/client-mutations'
import { disclosureSummaryClass, fieldLabelClass, secondaryButtonClass, textLinkClass } from '@/core/ui/app/classes'
import {
  pickSavedViewFilters, savedViewsEndpoint, type SavedView, type SavedViewEntity, type SavedViewSummary,
} from '../saved-view-search'
import { WorkspaceLink } from './workspace-link'

interface SavedListViewsProps {
  entity: SavedViewEntity
  pathname: string
  filters: URLSearchParams
  canSave: boolean
  current?: SavedView
  unavailable: boolean
}

export function SavedListViews({ entity, pathname, filters, canSave, current, unavailable }: SavedListViewsProps) {
  const router = useRouter()
  const endpoint = savedViewsEndpoint(entity)
  const [views, reload] = useOperatorResource<SavedViewSummary[]>(endpoint)
  const hydrated = useHydrated()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const viewHref = (id: string) => `${pathname}?view=${id}`

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const form = event.currentTarget
    const fields = new FormData(form)
    setBusy(true)
    setError('')
    try {
      const { id } = await postJson<{ id: string }>(endpoint, {
        name: fields.get('name'),
        visibility: fields.get('visibility'),
        filters: pickSavedViewFilters(entity, filters),
      })
      form.reset()
      await router.navigate({ href: viewHref(id) })
      reload()
    } catch (error) {
      setError(error instanceof Error ? error.message : 'Could not save the view. Try again.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <section aria-label="Saved views" className="mt-4 space-y-3 border-t border-penny-line pt-4">
      <h2 className="font-semibold">Saved views</h2>
      {current ? <p className="break-words text-sm">Viewing <strong>{current.name}</strong> · {current.visibility}</p> : null}
      {unavailable ? <p role="alert" className="text-sm">Saved view unavailable. Choose another view or clear the filters.</p> : null}
      {views.kind === 'loading' ? <p className="text-sm text-penny-muted">Loading saved views…</p> : null}
      {views.kind === 'ready' && views.data.length > 0 ? (
        <ul className="flex flex-wrap gap-x-5 gap-y-1">
          {views.data.map(view => <li key={view.id} className="min-w-0 max-w-full">
            <WorkspaceLink href={viewHref(view.id)} aria-current={current?.id === view.id ? 'page' : undefined}
              className={`${textLinkClass} inline-flex min-h-11 max-w-full items-center gap-2 text-sm`}>
              <span className="min-w-0 break-words">{view.name}</span>
              <span className="text-penny-muted">· {view.visibility}</span>
            </WorkspaceLink>
          </li>)}
        </ul>
      ) : null}
      {views.kind === 'error' ? (
        <p role="status" className="flex flex-wrap items-center gap-3 text-sm">
          Could not load saved views. <button type="button" className={secondaryButtonClass} onClick={reload}>Try again</button>
        </p>
      ) : null}
      {canSave ? (
        <details>
          <summary className={disclosureSummaryClass}>Save current view</summary>
          <form aria-label="Save current view" method="post" onSubmit={save} className="mt-3">
            <fieldset disabled={!hydrated || busy} className="flex min-w-0 flex-wrap items-end gap-3">
              <label className={`${fieldLabelClass} min-w-0 basis-52`}>
                View name<input className={fieldClass} name="name" required maxLength={120} />
              </label>
              <label className={fieldLabelClass}>
                Visibility
                <select className={fieldClass} name="visibility" defaultValue="private">
                  <option value="private">Private</option>
                  <option value="shared">Shared with operators</option>
                </select>
              </label>
              <button className={secondaryButtonClass}>{busy ? 'Saving…' : 'Save view'}</button>
            </fieldset>
          </form>
          {error ? <p role="alert" className="mt-2 text-sm">{error}</p> : null}
        </details>
      ) : null}
    </section>
  )
}
