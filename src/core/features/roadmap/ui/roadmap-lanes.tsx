import { roadmapStatusLabel } from '@/core/app/ui/operator-format'
import type { OperatorRoadmapCard, OperatorRoadmapStatus } from '@/core/shared/api/operator'
import { windowEnd } from '@/core/features/planning/risk'
import type { RoadmapPageData } from '../view-routes'
import { RoadmapCard } from './roadmap-card'

const statuses: readonly OperatorRoadmapStatus[] = ['exploring', 'planned', 'in_progress', 'shipped', 'dropped']
const horizons = ['Now', 'Next', 'Later'] as const
const monthLabel = new Intl.DateTimeFormat('en', { month: 'long', year: 'numeric', timeZone: 'UTC' })

function quarter(date: string) {
 return Number(date.slice(0, 4)) * 4 + Math.floor((Number(date.slice(5, 7)) - 1) / 3)
}

function deliveryDate(item: OperatorRoadmapCard) {
 const target = windowEnd(item.targetWindow)
 const release = windowEnd(item.releaseDate)
 return target && release ? (target < release ? target : release) : target ?? release
}

function laneLabel(key: string, layout: NonNullable<RoadmapPageData['definition']['layout']>) {
 if (layout === 'status') return roadmapStatusLabel(key as OperatorRoadmapStatus)
 if (layout === 'horizon' || key === 'Unscheduled') return key
 if (layout === 'quarter') return `${key.slice(0, 4)} Q${key.slice(-1)}`
 return monthLabel.format(new Date(`${key}-01T00:00:00Z`))
}

function groupRoadmap({ definition, today, items }: RoadmapPageData) {
 const layout = definition.layout ?? 'status'
 const currentQuarter = quarter(today)
 const groups = new Map<string, OperatorRoadmapCard[]>()
 for (const key of layout === 'status' ? statuses : layout === 'horizon' ? horizons : []) groups.set(key, [])
 for (const item of items) {
  const date = deliveryDate(item)
  const plannedQuarter = date ? quarter(date) : Infinity
  let key: string = item.status
  if (layout === 'horizon') {
   key = item.status === 'in_progress' || plannedQuarter <= currentQuarter ? 'Now' : plannedQuarter === currentQuarter + 1 ? 'Next' : 'Later'
  } else if (layout === 'month' || layout === 'quarter') {
   key = date ? layout === 'month' ? date.slice(0, 7) : `${date.slice(0, 4)}-Q${plannedQuarter % 4 + 1}` : 'Unscheduled'
  }
  const lane = groups.get(key)
  if (lane) lane.push(item)
  else groups.set(key, [item])
 }
 const entries = [...groups]
 if (layout === 'month' || layout === 'quarter') entries.sort(([a], [b]) => a.localeCompare(b))
 return entries.map(([key, items]) => ({ key, label: laneLabel(key, layout), items }))
}

export function RoadmapLanes({ data, onSaved }: { data: RoadmapPageData; onSaved: () => void }) {
 const timeline = data.definition.layout === 'month' || data.definition.layout === 'quarter'
 return (
  <div className={timeline ? 'space-y-4' : 'grid min-w-0 grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-3'}>
   {groupRoadmap(data).map(({ key, label, items }) => (
    <section key={key} className="min-w-0 rounded-xl border border-penny-line bg-penny-paper/60 p-3" aria-labelledby={`roadmap-lane-${key}`}>
     <div className="flex items-center justify-between gap-3">
      <h2 id={`roadmap-lane-${key}`} className="text-base font-bold text-penny-ink">{label}</h2>
      <span className="min-w-7 rounded-full border border-penny-line bg-penny-card px-2 py-0.5 text-center text-xs font-semibold text-penny-muted tabular-nums">{items.length}</span>
     </div>
     <div className={timeline ? 'mt-3 grid min-w-0 gap-3 sm:grid-cols-2 xl:grid-cols-3' : 'mt-3 space-y-3'}>
      {items.length ? items.map(item => (
       <div className="min-w-0" key={item.id} id={`roadmap-${item.id}`}><RoadmapCard item={item} onSaved={onSaved} /></div>
      )) : <p className="rounded-lg border border-dashed border-penny-line bg-penny-card/60 px-3 py-4 text-sm leading-6 text-penny-muted">{(data.definition.layout ?? 'status') === 'status' ? 'No items in this stage.' : 'No items in this group.'}</p>}
     </div>
    </section>
   ))}
  </div>
 )
}
