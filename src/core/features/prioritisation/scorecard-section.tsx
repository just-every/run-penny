import { useId, useState } from 'react'
import { Field, LoopForm, controlClass, useLoopOptions } from '@/core/app/ui/loop-form'
import { useOperatorResource } from '@/core/app/ui/operator-resource'
import { OperatorResourceFailure, OperatorResourceLoading, OperatorResourceNotFound, OperatorSessionExpired } from '@/core/app/ui/operator-resource-state'
import { WorkspaceLink } from '@/core/features/workspace/ui/workspace-link'
import { disclosureSummaryClass, fieldLabelClass, paperCardClass, textLinkClass } from '@/core/ui/app/classes'
import { ScorecardEditor } from './scorecard-editor'
import { ScorecardIdea } from './scorecard-idea'
import { scorecardPath } from './scorecard-model'
import type { listScorecards } from './scorecard-repository'
import type { ScorecardRanking } from './scorecard-ranking'

export function ScorecardSection({ selected }: { selected: string | null }) {
 const [cards, reload] = useOperatorResource<Awaited<ReturnType<typeof listScorecards>>>(scorecardPath)
 return <>
  <section className={`${paperCardClass} p-5`} aria-label="Scorecards">
   <h2 className="text-xl font-bold">Scorecards</h2>
   <p className="mt-2 text-sm text-penny-muted">Compare requests or features using shared criteria and independent operator ratings.</p>
   {cards.kind === 'loading' ? <OperatorResourceLoading label="Loading scorecards…" /> :
    cards.kind === 'session_expired' ? <OperatorSessionExpired /> :
    cards.kind !== 'ready' ? <OperatorResourceFailure title="Could not load scorecards." onRetry={reload} /> :
    cards.data.length > 0 && <ul className="mt-4 space-y-2">
     {cards.data.map(card => <li key={card.id} className="break-words">
      <WorkspaceLink className={textLinkClass} href={`/app/prioritisation?scorecard=${card.id}`}>{card.name}</WorkspaceLink>
      <span className="ml-2 text-sm text-penny-muted">{card.entity === 'requests' ? 'Requests' : 'Features'}</span>
     </li>)}
    </ul>}
   <ScorecardEditor onSaved={reload} />
  </section>
  {selected && <SelectedScorecard key={selected} id={selected} onRevised={reload} />}
 </>
}

function SelectedScorecard({ id, onRevised }: { id: string; onRevised: () => void }) {
 const segmentLabel = useId()
 const [segment, setSegment] = useState('')
 const [limit, setLimit] = useState(25)
 const [ranking, reload] = useOperatorResource<ScorecardRanking>(`${scorecardPath}/${id}${segment ? `?segment=${segment}` : ''}`)
 const data = ranking.kind === 'ready' ? ranking.data : null
 // Keep a usable segment control while the filtered ranking loads or if a segment was removed.
 const [segments, reloadSegments] = useOperatorResource<{ id: string; name: string }[]>('/api/operator/segments')
 return <section className={`${paperCardClass} min-w-0 p-5`} aria-label="Scorecard ranking">
  {data && <><h2 className="break-words text-2xl font-bold">{data.current.name}</h2>
   <p className="mt-2 text-sm text-penny-muted">Revision {data.current.revision} · {data.entity === 'requests' ? 'Requests' : 'Features'}</p>
   <ScorecardEditor key={data.current.id} card={data} onSaved={() => { reload(); onRevised() }} />
  </>}
  <div className="mt-4">
   {segments.kind === 'ready' ? <label className={`${fieldLabelClass} max-w-sm`}><span id={segmentLabel}>Segment</span>
    <select aria-labelledby={segmentLabel} className={controlClass} value={segment} onChange={event => { setSegment(event.target.value); setLimit(25) }}>
     <option value="">All segments</option>
     {segments.data.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
    </select>
   </label> : segments.kind === 'error' && <OperatorResourceFailure title="Could not load segments." onRetry={reloadSegments} />}
   <SegmentEditor onSaved={() => { reloadSegments(); reload() }} />
  </div>
  {ranking.kind === 'loading' ? <OperatorResourceLoading label="Loading scorecard ranking…" /> :
   ranking.kind === 'session_expired' ? <OperatorSessionExpired /> :
   ranking.kind === 'not_found' ? <OperatorResourceNotFound title="Ranking unavailable">This scorecard or segment could not be found.</OperatorResourceNotFound> :
   ranking.kind !== 'ready' ? <OperatorResourceFailure title="Could not load scorecard ranking." onRetry={reload} /> : <>
    <p className="mt-5 text-sm text-penny-muted">Each rating is divided by its scale maximum and weighted. The rank uses the average of operators’ weighted results for this revision. A segment includes ideas with votes or linked evidence from its accounts.</p>
    <ol className="mt-4 space-y-4" aria-label="Ranked ideas">
     {ranking.data.rows.slice(0, limit).map((idea, index) =>
      <ScorecardIdea key={`${ranking.data.current.id}:${idea.id}`} card={ranking.data} idea={idea} rank={index + 1} onSaved={reload} />)}
    </ol>
    {!ranking.data.rows.length && <p className="mt-4 text-penny-muted">{segment ? 'No ideas have demand from this segment.' : 'No ideas to score yet.'}</p>}
    {limit < ranking.data.rows.length && <button type="button" className="mt-4 min-h-11 underline" onClick={() => setLimit(n => n + 25)}>Show more ideas</button>}
   </>}
 </section>
}

function SegmentEditor({ onSaved }: { onSaved: () => void }) {
 const options = useLoopOptions()
 return <details className="group mt-3">
  <summary className={disclosureSummaryClass}>Create account-owner segment</summary>
  <div className="mt-3">
   <LoopForm title="Create account-owner segment" action="/api/operator/segments" frame="hidden" submit="Save segment" reset
    disabled={options.kind !== 'ready'} onSaved={onSaved}
    transform={data => ({ name: data.get('name'), rule: { attribute: 'internalOwnerId', operator: 'equals', value: data.get('owner') } })}>
    <Field name="name" label="Segment name" required />
    <Field name="owner" label="Account owner" choices={options.kind === 'ready' ? options.data.operators : []} required />
    {options.kind === 'loading' && <OperatorResourceLoading label="Loading account owners…" />}
    {options.kind === 'session_expired' && <OperatorSessionExpired />}
    {options.kind === 'error' && <OperatorResourceFailure title="Could not load account owners." onRetry={options.reload} />}
   </LoopForm>
  </div>
 </details>
}
