import { useState } from 'react'
import { useLocation } from '@tanstack/react-router'
import { OperatorPageHeader } from '@/core/app/ui/operator-page-header'
import { OperatorCard, OperatorRoadmapStatus } from '@/core/app/ui/operator-primitives'
import {
  OperatorEmpty, OperatorResourceFailure, OperatorResourceLoading, OperatorSessionExpired,
} from '@/core/app/ui/operator-resource-state'
import { ListControls, useOperatorList } from '@/core/features/workspace/ui/list-controls'
import { secondaryButtonClass } from '@/core/ui/app/classes'
import { roadmapCsvPath, roadmapShareApi, type SharedRoadmapItem } from '../share-view'

export function SharedRoadmapPage() {
  const { searchStr } = useLocation()
  const [state, retry, page] = useOperatorList<SharedRoadmapItem>(roadmapShareApi)
  const [copyMessage, setCopyMessage] = useState('')

  async function copyLink() {
    try {
      await navigator.clipboard.writeText(window.location.href)
      setCopyMessage('Link copied.')
    } catch {
      setCopyMessage('Copy the address from your browser.')
    }
  }

  return <>
    <OperatorPageHeader eyebrow="Internal roadmap" title="Shared roadmap" action={state.kind === 'ready' ?
      <div className="flex flex-wrap items-center gap-3">
        <button type="button" className={secondaryButtonClass} onClick={copyLink}>Copy share link</button>
        <a className={secondaryButtonClass} href={roadmapCsvPath + searchStr}>Download page CSV</a>
        {copyMessage ? <span role="status" className="text-sm text-penny-muted">{copyMessage}</span> : null}
      </div> : null}>
      A read-only view for signed-in teammates.
    </OperatorPageHeader>
    {state.kind === 'loading' ? <OperatorResourceLoading label="Loading roadmap items…" /> : null}
    {state.kind === 'session_expired' ? <OperatorSessionExpired /> : null}
    {state.kind === 'not_found' || state.kind === 'error' ?
      <OperatorResourceFailure title="We could not load the shared roadmap." onRetry={retry}
        status={state.kind === 'error' ? state.status : 404}
        message={state.kind === 'error' ? state.message : undefined} /> : null}
    {state.kind === 'ready' ? <>
      <ListControls page={page} entity="roadmap" hideForm />
      {state.data.length ? <ol className="grid min-w-0 gap-4 sm:grid-cols-2" aria-label="Roadmap items">
        {state.data.map((item, index) => <li key={index} className="min-w-0">
          <OperatorCard className="h-full space-y-3 p-4">
            <OperatorRoadmapStatus status={item.status} />
            <h2 className="break-words text-lg font-bold">{item.title}</h2>
            {item.summary ? <p className="whitespace-pre-wrap break-words text-penny-muted">{item.summary}</p> : null}
          </OperatorCard>
        </li>)}
      </ol> : <OperatorEmpty title="No roadmap items on this page.">Open the internal roadmap to change the filters.</OperatorEmpty>}
    </> : null}
  </>
}
