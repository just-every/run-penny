import { ReleasePlanning } from '@/core/features/planning/panel'
import { useState } from 'react'
import type { ObjectiveOption } from '@/core/features/hierarchy/objectives/repository'
import { ObjectiveBoard } from './objective-board'
import { StatusDrafts } from '@/core/features/releases/ui/status-drafts'
import { useLocation } from '@tanstack/react-router'
import { OperatorPageHeader } from '@/core/app/ui/operator-page-header'
import { OperatorEmpty, OperatorResourceFailure, OperatorResourceLoading, OperatorResourceNotFound, OperatorSessionExpired } from '@/core/app/ui/operator-resource-state'
import { useOperatorResource } from '@/core/app/ui/operator-resource'
import { WorkspaceLink } from '@/core/features/workspace/ui/workspace-link'
import { secondaryButtonClass, textLinkClass } from '@/core/ui/app/classes'
import { roadmapCsvPath, roadmapSharePath, roadmapShareQuery } from '../share-view'
import { roadmapHref } from '../view-query'
import type { RoadmapPageData } from '../view-routes'
import { RoadmapLanes } from './roadmap-lanes'
import { RoadmapViewControls } from './view-controls'

export function RoadmapPage() {
 const [generation, setGeneration] = useState(0)
 const location = useLocation()
 const [roadmap, retry] = useOperatorResource<RoadmapPageData>(`/api/operator/roadmap${location.searchStr}`)
 const [objectives, retryObjectives] = useOperatorResource<ObjectiveOption[]>('/api/operator/objectives')
 const refresh = () => { retry(); setGeneration(value => value + 1) }
 const data = roadmap.kind === 'ready' ? roadmap.data : null
 const shareQuery = data ? roadmapShareQuery(data.definition, data.page) : ''
 const byObjective = data?.definition.group === 'objective' && (data.definition.layout ?? 'status') === 'status'
 const empty = !byObjective && data?.items.length === 0
 const filtered = data && Object.keys(data.definition).some(key => key !== 'layout' && key !== 'sort')
 const planningItemHref = (id: string) => {
  const anchor = `#roadmap-${id}`
  if (data?.items.some(item => item.id === id)) return anchor
  return roadmapHref({ item: id, layout: data?.definition.layout }, location.searchStr) + anchor
 }
 return (
  <>
   <OperatorPageHeader eyebrow="Internal roadmap" title="Turn commitments into an honest delivery promise."
    art={empty || roadmap.kind === 'error' ? null : { note: 'Planned → In\u00a0progress → Shipped' }}
    action={data ? <div className="flex flex-wrap gap-3">
     <WorkspaceLink className={secondaryButtonClass} href={roadmapSharePath + shareQuery}>Share read-only view</WorkspaceLink>
     <a className={secondaryButtonClass} href={roadmapCsvPath + shareQuery}>Download page CSV</a>
    </div> : null}>
    Track delivery without confusing internal confidence, notes, or account context with what customers are told publicly.
   </OperatorPageHeader>
   {data ? <RoadmapViewControls data={data} objectives={objectives.kind==='ready'?objectives.data:undefined} /> : null}
   <section className="mt-6 sm:mt-8" aria-labelledby="roadmap-heading">
    <h2 id="roadmap-heading" className="sr-only">Roadmap items</h2>
    {data?.definition.active ? <p className="mb-4 text-base font-semibold text-penny-muted">Showing Planned and In progress delivery items.</p> : null}
    {roadmap.kind === 'loading' ? <OperatorResourceLoading label="Loading roadmap items…" /> : null}
    {roadmap.kind === 'session_expired' ? <OperatorSessionExpired /> : null}
    {roadmap.kind === 'not_found' ? <>
     <OperatorResourceNotFound title="Roadmap view unavailable">This saved view could not be found in this workspace.</OperatorResourceNotFound>
     <WorkspaceLink className={textLinkClass} href="/app/roadmap">Open the roadmap</WorkspaceLink>
    </> : null}
    {roadmap.kind === 'error' ? <OperatorResourceFailure title="We could not load the roadmap." status={roadmap.status} message={roadmap.message} onRetry={retry} /> : null}
    {empty && data.definition.active ? <OperatorEmpty title="No active delivery items.">
     Planned and In progress items will appear here.
    </OperatorEmpty> : null}
    {empty && !data.definition.active ? <OperatorEmpty title={filtered ? 'No roadmap items match.' : data.total ? 'No roadmap items on this page.' : 'No roadmap items have been created.'}>
     {filtered ? <WorkspaceLink className={textLinkClass} href={roadmapHref({ layout: data.definition.layout }, location.searchStr)}>Clear roadmap filters</WorkspaceLink> : 'A committed decision can create an internal roadmap item.'}
    </OperatorEmpty> : null}
    {data && byObjective ? (
     objectives.kind === 'ready' ? <ObjectiveBoard items={data.items} objectives={objectives.data} selected={data.definition.objective}
      showFeatureOnly={data.page === 1 && Object.keys(data.definition).every(key => ['layout','objective','group','sort'].includes(key))} onSaved={refresh}/> :
     objectives.kind === 'loading' ? <OperatorResourceLoading label="Loading objectives…"/> :
     objectives.kind === 'session_expired' ? <OperatorSessionExpired/> :
     <OperatorResourceFailure title="Could not load objectives." onRetry={retryObjectives}/>
    ) : null}
    {data && !byObjective && !empty ? <RoadmapLanes data={data} onSaved={refresh} /> : null}
   </section>
   <ReleasePlanning generation={generation} onPlanSaved={retry} itemHref={planningItemHref} />
   <StatusDrafts generation={generation} />
  </>
 )
}
