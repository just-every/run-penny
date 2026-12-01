import type { ObjectiveOption } from '@/core/features/hierarchy/objectives/repository'
import type { OperatorRoadmapCard } from '@/core/shared/api/operator'
import { WorkspaceLink } from '@/core/features/workspace/ui/workspace-link'
import { textLinkClass } from '@/core/ui/app/classes'
import { RoadmapCard } from './roadmap-card'

export function ObjectiveBoard({items, objectives, selected, showFeatureOnly, onSaved}: {
 items: readonly OperatorRoadmapCard[]
 objectives: readonly ObjectiveOption[]
 selected?: string
 showFeatureOnly: boolean
 onSaved: () => void
}) {
 const byObjective = new Map<string, OperatorRoadmapCard[]>()
 const unlinked: OperatorRoadmapCard[] = []
 for (const item of items) {
  if (!item.objectiveIds?.length) unlinked.push(item)
  for (const id of item.objectiveIds ?? []) {
   const bucket = byObjective.get(id) ?? []
   bucket.push(item)
   byObjective.set(id, bucket)
  }
 }
 const groups = objectives
  .filter(objective => !selected || objective.id === selected)
  .map(objective => ({...objective, items: byObjective.get(objective.id) ?? []}))
  .filter(group => group.items.length || (showFeatureOnly && group.features.length))
 if (!selected && unlinked.length) groups.push({id: 'unlinked', name: 'No objective', features: [], items: unlinked})
 if (!groups.length) return <p className="text-penny-muted">No roadmap items match these filters.</p>
 const editableGroup = new Map<string, string>()
 for (const group of groups) {
  for (const item of group.items) {
   if (!editableGroup.has(item.id)) editableGroup.set(item.id, group.id)
  }
 }
 return <div className="grid min-w-0 gap-4 sm:grid-cols-2 xl:grid-cols-3">
  {groups.map(group => <section key={group.id} className="min-w-0 rounded-xl border border-penny-line bg-penny-paper/60 p-3" aria-labelledby={`objective-roadmap-${group.id}`}>
   <h3 id={`objective-roadmap-${group.id}`} className="break-words font-bold text-penny-ink">{group.name}</h3>
   {group.features.length ? <ul aria-label="Linked features" className="mt-2 space-y-1 text-sm">
    {group.features.map(feature => <li key={feature.id} className="break-words">
     <WorkspaceLink className={textLinkClass} href={`/app/features#features-${feature.id}`}>{feature.name}</WorkspaceLink>
    </li>)}
   </ul> : null}
   <div className="mt-3 space-y-3">
    {group.items.map(item => editableGroup.get(item.id) === group.id
     ? <div key={item.id} id={`roadmap-${item.id}`} className="scroll-mt-24"><RoadmapCard item={item} onSaved={onSaved}/></div>
     : <div key={item.id} className="rounded-lg border border-penny-line bg-penny-card p-4">
      <a href={`#roadmap-${item.id}`} className={`${textLinkClass} break-words`}>{item.title}</a>
     </div>)}
   </div>
  </section>)}
 </div>
}
