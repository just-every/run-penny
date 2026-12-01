import type { ObjectiveOption } from '@/core/features/hierarchy/objectives/repository'
import { useEffect, useId, useState } from 'react'
import { useLocation } from '@tanstack/react-router'
import { LoopForm, controlClass } from '@/core/app/ui/loop-form'
import { useHydrated } from '@/core/app/ui/hydrated'
import { OperatorOptionsState } from '@/core/app/ui/operator-options-state'
import { useOperatorResource } from '@/core/app/ui/operator-resource'
import { ListControls } from '@/core/features/workspace/ui/list-controls'
import { WorkspaceLink } from '@/core/features/workspace/ui/workspace-link'
import { disclosureSummaryClass, fieldLabelClass, secondaryButtonClass, textLinkClass } from '@/core/ui/app/classes'
import { roadmapFacets, roadmapHref, roadmapLayouts, roadmapViewsPath, type RoadmapFacet } from '../view-query'
import type { RoadmapPageData, RoadmapViewOptions } from '../view-routes'

const layouts = Object.entries(roadmapLayouts) as [keyof typeof roadmapLayouts, string][]
const facets = Object.entries(roadmapFacets) as [RoadmapFacet, string][]

export function RoadmapViewControls({ data, objectives }: { data: RoadmapPageData; objectives?: readonly ObjectiveOption[] }) {
 const location = useLocation()
 const [options, reload] = useOperatorResource<RoadmapViewOptions>(roadmapViewsPath)
 useEffect(() => {
  window.addEventListener('penny:loop-saved', reload)
  return () => window.removeEventListener('penny:loop-saved', reload)
 }, [reload])
 const { definition, saved } = data
 const layout = definition.layout ?? 'status'
 const { search } = new URL(roadmapHref(definition, location.searchStr), 'https://document.invalid')
 if (options.kind !== 'ready') {
  return <OperatorOptionsState state={options} loading="Loading roadmap view options…" failure="Could not load roadmap view options" reload={reload} />
 }
 return (
  <>
   <div className="mt-6 flex flex-wrap items-center gap-2" role="group" aria-label="Roadmap layout">
    {layouts.map(([value, label]) => (
     <WorkspaceLink key={value} className={`${secondaryButtonClass} ${layout === value ? 'border-penny-ink font-bold' : ''}`}
      aria-current={layout === value ? 'true' : undefined} href={layout === value ? location.href : roadmapHref({ ...definition, layout: value, page: data.page > 1 ? data.page : undefined }, location.searchStr)}>{label}</WorkspaceLink>
    ))}
   </div>
   <ListControls page={data} entity="roadmap" roadmapObjectives={objectives} formSearch={search} clearHref={roadmapHref({ layout }, location.searchStr)}>
    <input type="hidden" name="layout" value={layout} />
    {facets.filter(([key]) => key !== 'linkedTag' || definition.linkedTag).map(([key, label]) => {
     const choices = options.data.facets[key], value = definition[key] ?? ''
     return (
      <label key={key} className={fieldLabelClass}>
       {label}
       <select className={controlClass} name={key} defaultValue={value}>
        <option value="">All</option>
        {value && !choices.some(choice => choice.id === value) ? <option value={value}>Unavailable selection</option> : null}
        {choices.map(choice => <option key={choice.id} value={choice.id}>{choice.label}</option>)}
       </select>
      </label>
     )
    })}
   </ListControls>
   {saved ? <SavedViewLink key={saved.id} id={saved.id} name={saved.name} /> : null}
   <details className="group rounded-xl border border-penny-line bg-penny-card px-4 py-2">
    <summary className={disclosureSummaryClass}>Saved roadmap views</summary>
    <div className="space-y-4 py-3">
     {options.data.saved.length ? (
      <nav aria-label="Saved roadmap views">
       <ul className="space-y-2">
        {options.data.saved.map(view => (
         <li key={view.id}>
          <WorkspaceLink className={`${textLinkClass} [overflow-wrap:anywhere]`} aria-current={saved?.id === view.id ? 'page' : undefined}
           href={roadmapHref({ view: view.id })}>{view.name}</WorkspaceLink>
         </li>
        ))}
       </ul>
      </nav>
     ) : <p className="text-sm text-penny-muted">No saved views yet.</p>}
     <LoopForm title="Save roadmap view" action={roadmapViewsPath} submit="Save view" reset
      transform={form => ({ name: form.get('name'), definition })}>
      <label className={fieldLabelClass}>
       View name
       <input className={controlClass} name="name" required maxLength={160} />
      </label>
      <p className="text-sm text-penny-muted">Saves the current layout and applied filters for operators in this workspace.</p>
     </LoopForm>
    </div>
   </details>
  </>
 )
}

function SavedViewLink({ id, name }: { id: string; name: string }) {
 const [message, setMessage] = useState('')
 const hydrated = useHydrated()
 const label = useId()
 const href = roadmapHref({ view: id })
 async function copy() {
  const url = new URL(href, window.location.origin).href
  try {
   await navigator.clipboard.writeText(url)
   setMessage('Link copied.')
  } catch {
   setMessage('Open the view link to copy it from the address bar.')
  }
 }
 return (
  <section className="mb-4 flex flex-wrap items-center gap-3" aria-labelledby={label}>
   <h2 id={label} className="font-bold [overflow-wrap:anywhere]">{name}</h2>
   <WorkspaceLink className={textLinkClass} href={href}>View link</WorkspaceLink>
   <button type="button" className={secondaryButtonClass} disabled={!hydrated} onClick={() => void copy()}>Copy view link</button>
   {message ? <p className="text-sm text-penny-muted" role="status">{message}</p> : null}
  </section>
 )
}
