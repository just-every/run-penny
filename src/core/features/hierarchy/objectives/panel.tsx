import { useEffect, useRef, useState } from 'react'
import { FoldOpenWhenEmpty } from '@/core/app/ui/fold-open-when-empty'
import { Field, LoopForm, controlClass } from '@/core/app/ui/loop-form'
import { useOperatorResource } from '@/core/app/ui/operator-resource'
import { OperatorResourceFailure, OperatorResourceLoading, OperatorSessionExpired } from '@/core/app/ui/operator-resource-state'
import { WorkspaceLink } from '@/core/features/workspace/ui/workspace-link'
import { disclosureSummaryClass, paperCardClass, secondaryButtonClass, textLinkClass } from '@/core/ui/app/classes'
import { maxKeyResults, objectiveKinds, type ObjectiveLink } from './input'
import type { Objective, ObjectiveCatalog } from './repository'

const path = '/api/operator/hierarchy/objectives'
const labels = { feature: 'Feature', decision: 'Decision', roadmap: 'Roadmap item' }
const linkedLabels = { feature: 'Linked features', decision: 'Linked decisions', roadmap: 'Linked roadmap items' }
const targetPaths = {
 feature: (id: string) => `/app/features#features-${id}`,
 decision: (_id: string, slug: string) => `/app/decisions/${slug}`,
 roadmap: (id: string) => `/app/roadmap?item=${id}#roadmap-${id}`,
}

export function ObjectivesPanel({ generation }: { generation: number }) {
 const [resource, reload] = useOperatorResource<ObjectiveCatalog>(path)
 useEffect(() => { if (generation) reload() }, [generation, reload])
 return <section className={`${paperCardClass} scroll-mt-24 p-5`} id="product-objectives" tabIndex={-1} aria-labelledby="objectives-heading">
  <h2 id="objectives-heading" className="text-xl font-bold">Product objectives</h2>
  {resource.kind === 'loading' ? <OperatorResourceLoading label="Loading objectives…"/> :
   resource.kind === 'session_expired' ? <OperatorSessionExpired/> :
   resource.kind !== 'ready' ? <OperatorResourceFailure title="Could not load objectives." onRetry={reload}/> :
   <Objectives data={resource.data} reload={reload}/>}
 </section>
}

function Objectives({data, reload}: {data: ObjectiveCatalog; reload: () => void}) {
 return <>
  <FoldOpenWhenEmpty empty={!data.objectives.length} className="group mt-4" summary={<summary className={disclosureSummaryClass}>Create objective</summary>}>
   <div className="mt-3"><ObjectiveEditor owners={data.owners} reload={reload}/></div>
  </FoldOpenWhenEmpty>
  {data.objectives.map(objective => <article key={objective.id} className="mt-5 min-w-0 rounded-lg border border-penny-line p-4" aria-label={objective.name}>
   <h3 className="break-words text-lg font-bold">{objective.name}</h3>
   <p className="mt-2 break-words text-sm text-penny-muted">{objective.ownerName} · <time dateTime={objective.startsOn}>{objective.startsOn}</time> to <time dateTime={objective.endsOn}>{objective.endsOn}</time></p>
   {objective.keyResults.length ? <ul aria-label="Key results" className="mt-3 space-y-1 text-sm">
    {objective.keyResults.map((result, index) => <li key={index} className="break-words">
     <strong>{result.name}</strong> · Target {result.target}
    </li>)}
   </ul> : null}
   <details className="group mt-4">
    <summary className={disclosureSummaryClass}>Edit objective</summary>
    <div className="mt-3"><ObjectiveEditor key={objective.revision} objective={objective} owners={data.owners} reload={reload}/></div>
   </details>
   <ObjectiveLinks objective={objective} targets={data.targets} reload={reload}/>
  </article>)}
 </>
}

function ObjectiveEditor({objective, owners, reload}: {objective?: Objective; owners: ObjectiveCatalog['owners']; reload: () => void}) {
 const [rows, setRows] = useState(() => objective?.keyResults.map((result, id) => ({id, ...result})) ?? [])
 const nextRow = useRef(rows.length)
 const choices = owners.map(owner => ({id: owner.id, label: owner.displayName}))
 if (objective && !choices.some(owner => owner.id === objective.ownerId)) {
  choices.unshift({id: objective.ownerId, label: `${objective.ownerName} (unavailable)`})
 }
 const title = objective ? 'Edit objective' : 'Create objective'
 return <LoopForm title={title} action={objective ? `${path}/${objective.id}` : path} method={objective ? 'PATCH' : 'POST'}
  submit={objective ? 'Save changes' : 'Create objective'} reset={!objective}
  onSaved={() => { if (!objective) setRows([]); reload() }}
  transform={form => ({
   name: form.get('name'), ownerId: form.get('ownerId'), startsOn: form.get('startsOn'), endsOn: form.get('endsOn'),
   keyResults: rows.map(({id}) => ({name: form.get(`result-${id}`), target: form.get(`target-${id}`)})),
   ...(objective ? {revision: objective.revision} : {}),
  })}>
  <Field name="name" label="Objective name" value={objective?.name} required/>
  <Field name="ownerId" label="Objective owner" value={objective?.ownerId} choices={choices} required/>
  <div className="grid min-w-0 gap-3 sm:grid-cols-2">
   <Field name="startsOn" label="Start date" type="date" value={objective?.startsOn} required/>
   <Field name="endsOn" label="End date" type="date" value={objective?.endsOn} required/>
  </div>
  {rows.map(({id, name, target}, index) => <fieldset key={id} className="min-w-0 space-y-3 rounded-lg border border-penny-line p-3">
   <legend className="px-1 font-semibold">Key result {index + 1}</legend>
   <Field name={`result-${id}`} label="Key result name" value={name} required/>
   <Field name={`target-${id}`} label="Target" value={target} required/>
   <button type="button" className={secondaryButtonClass} onClick={() => setRows(current => current.filter(row => row.id !== id))}>Remove key result</button>
  </fieldset>)}
  {rows.length < maxKeyResults ? <button type="button" className={secondaryButtonClass} onClick={() => {
   const id = nextRow.current++
   setRows(current => [...current, {id, name:'', target:''}])
  }}>Add key result</button> : null}
 </LoopForm>
}

function ObjectiveLinks({objective, targets, reload}: {objective: Objective; targets: ObjectiveCatalog['targets']; reload: () => void}) {
 const [kind, setKind] = useState<ObjectiveLink['kind']>('feature')
 const [linked, setLinked] = useState(true)
 const choices = targets[kind].filter(target => objective.links[kind].includes(target.id) !== linked)
 return <>
  {objectiveKinds.map(kind => {
   const attached = targets[kind].filter(target => objective.links[kind].includes(target.id))
   if (!attached.length) return null
   return <ul key={kind} aria-label={linkedLabels[kind]} className="mt-3 space-y-1 text-sm">
    {attached.map(target => <li key={target.id} className="break-words">
     {labels[kind]} · <WorkspaceLink href={targetPaths[kind](target.id, target.slug)} className={textLinkClass}>{target.name}</WorkspaceLink>
    </li>)}
   </ul>
  })}
  <details className="group mt-4">
   <summary className={disclosureSummaryClass}>Manage objective links</summary>
   <div className="mt-3"><LoopForm title="Manage objective links" action={`${path}/${objective.id}/link`} method="PUT" submit="Save link"
    disabled={!choices.length} onSaved={reload} transform={form => ({kind, targetId: form.get('targetId'), linked})}>
    <label className="block font-semibold">Record type
     <select aria-label="Record type" className={controlClass} value={kind} onChange={event => setKind(event.target.value as ObjectiveLink['kind'])}>
      {objectiveKinds.map(kind => <option key={kind} value={kind}>{labels[kind]}</option>)}
     </select>
    </label>
    <label className="block font-semibold">Link action
     <select aria-label="Link action" className={controlClass} value={linked ? 'attach' : 'detach'} onChange={event => setLinked(event.target.value === 'attach')}>
      <option value="attach">Attach to objective</option><option value="detach">Detach from objective</option>
     </select>
    </label>
    {choices.length ? <Field name="targetId" label={labels[kind]} choices={choices.map(target => ({id: target.id, label: target.name}))} required/>
     : <p className="text-sm text-penny-muted">No records available for this action.</p>}
   </LoopForm></div>
  </details>
 </>
}
