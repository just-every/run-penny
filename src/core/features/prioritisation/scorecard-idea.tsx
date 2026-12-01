import { LoopForm, controlClass } from '@/core/app/ui/loop-form'
import { disclosureSummaryClass, fieldLabelClass } from '@/core/ui/app/classes'
import { scorecardPath, type Criteria } from './scorecard-model'
import type { RankedIdea, ScorecardRanking } from './scorecard-ranking'

type Ballot = RankedIdea['ballots'][number]
const percentage = (value: number) => `${Number(value.toFixed(2))}%`

function Ratings({ ballots, criteria }: { ballots: Ballot[]; criteria: Criteria }) {
 return <ul className="mt-3 space-y-3">
  {ballots.map(ballot => <li key={ballot.id} className="break-words">
   <p className="font-semibold">{ballot.scorer}{ballot.yours ? ' (you)' : ''} · {percentage(ballot.weighted)}</p>
   <dl className="mt-1 grid gap-2 text-sm sm:grid-cols-2">
    {criteria.map((item, index) => <div key={index}>
     <dt>{item.name}</dt>
     <dd className="text-penny-muted">{ballot.ratings[index]} / {item.scale} · weight {item.weight}</dd>
    </div>)}
   </dl>
  </li>)}
 </ul>
}

export function ScorecardIdea({ card, idea, rank, onSaved }: { card: ScorecardRanking; idea: RankedIdea; rank: number; onSaved: () => void }) {
 const current = idea.ballots.filter(ballot => ballot.versionId === card.current.id)
 const yours = current.find(ballot => ballot.yours)
 return <li className="min-w-0 rounded-lg border border-penny-line p-4">
  <article aria-label={idea.title}>
   <h3 className="break-words text-lg font-bold">{rank}. {idea.title}</h3>
   <p className="mt-2 font-semibold">{idea.weighted === null ? 'Unscored' : `Weighted result ${percentage(idea.weighted)}`}</p>
   {current.length > 0 && <Ratings ballots={current} criteria={card.current.criteria} />}
   <details className="group mt-3">
    <summary className={disclosureSummaryClass}>{yours ? 'Edit your ratings' : 'Add your ratings'}</summary>
    <div className="mt-3">
     <LoopForm title={`Rate ${idea.title}`} frame="hidden" action={`${scorecardPath}/${card.id}/ideas?${new URLSearchParams({ idea: idea.id })}`} method="PUT"
      submit="Save ratings" onSaved={onSaved} transform={data => ({ versionId: card.current.id, ratings: card.current.criteria.map((_, index) => Number(data.get(`rating.${index}`))) })}>
      <div className="grid gap-3 sm:grid-cols-2">
       {card.current.criteria.map((item, index) => <label key={index} className={`${fieldLabelClass} break-words`}>
        {item.name} (1–{item.scale}, weight {item.weight})
        <input className={controlClass} name={`rating.${index}`} type="number" min="1" max={item.scale} step="1" defaultValue={yours?.ratings[index]} required />
       </label>)}
      </div>
     </LoopForm>
    </div>
   </details>
   {card.history.map(version => {
    const ballots = idea.ballots.filter(ballot => ballot.versionId === version.id)
    return ballots.length > 0 && <details key={version.id} className="group mt-3">
     <summary className={`${disclosureSummaryClass} break-words`}>Earlier ratings · revision {version.revision} · {version.name}</summary>
     <Ratings ballots={ballots} criteria={version.criteria} />
    </details>
   })}
  </article>
 </li>
}
