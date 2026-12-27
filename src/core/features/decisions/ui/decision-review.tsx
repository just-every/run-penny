import type { OperatorDecisionBrief } from '@/core/shared/api/operator'
import { Field, LoopForm, nullableForm, useLoopOptions } from '@/core/app/ui/loop-form'
import { OperatorCard } from '@/core/app/ui/operator-primitives'
import { useOperatorResource } from '@/core/app/ui/operator-resource'
import { OperatorOptionsState } from '@/core/app/ui/operator-options-state'
import { DecisionReviewHistory } from './decision-review-history'
import { reviewDateKind, reviewTiming, type ReviewCalendar } from './review-calendar'
import type { DecisionHistory } from '../history'

export function DecisionReview({ decision, onSaved, calendar }: {
  decision: OperatorDecisionBrief
  onSaved: () => void
  calendar: ReviewCalendar | undefined
}) {
 const options=useLoopOptions(),base=`/api/operator/decisions/${decision.id}`
 const [history,reload,{pending}]=useOperatorResource<DecisionHistory>(`${base}/history`)
 const saved=()=>{reload();onSaved()}
 if(!['committed','review_due'].includes(decision.state))return null
 return <section id="decision-review" aria-label="Decision revision and review" className="scroll-mt-24 space-y-4">
  {decision.state==='review_due' ? <OperatorCard className="p-5" role="status">
    <h2 className="font-bold text-penny-ink">Decision review is due</h2>
    <p className="mt-2 text-sm leading-6 text-penny-muted">Read the notes and check the selected bet before recording a review. Becoming due leaves the bet, roadmap and public status unchanged.</p>
  </OperatorCard> : null}
  <OperatorCard className="p-5">
    <h2 className="text-xl font-bold text-penny-ink">Commitment and review history</h2>
    {decision.state === 'committed' && reviewTiming(decision.reviewAt, calendar) === 'past' ?
      <p className="mt-2 text-sm leading-6 text-penny-muted">Check whether a review closed this schedule. Otherwise, it can take up to an hour after the date passes for Review due to appear.</p> : null}
    <div className="mt-4 space-y-4">
      <OperatorOptionsState state={history} loading="Loading commitment history…" failure="Could not load commitment history." reload={reload}/>
      {history.kind==='ready' && (pending
        ? <p role="status">Refreshing the review history…</p>
        : <DecisionReviewHistory history={history.data} decision={decision} calendar={calendar} />)}
    </div>
  </OperatorCard>
  {reviewDateKind(decision.reviewAt) === 'instant' ? <p className="font-semibold">This review has an exact timestamp. Both forms take calendar dates. Even the same day would replace the timestamp and start a new schedule.</p> : null}
  <div className="grid min-w-0 gap-4 lg:grid-cols-2">
    <LoopForm title="Complete decision review" action={`${base}/reviews`} submit="Record review" onSaved={saved} transform={nullableForm}>
      <Field name="note" label="Review note" required type="textarea"/>
      <Field name="reviewAt" label="Next review date" required type="date"/>
      <p className="text-sm text-penny-muted">To keep the commitment, record what you checked and choose a different date. A note alone does not complete a review.</p>
    </LoopForm>
    <LoopForm title="Revise commitment" action={`${base}/reviews`} submit="Commit new revision" disabled={history.kind!=='ready'||history.data.revisions.length===0} onSaved={saved} transform={data=>({note:data.get('reviewNote'),revision:{...Object.fromEntries([...data].filter(([key])=>key!=='reviewNote').map(([key,value])=>[key,value===''?null:value])),expectedRevision:history.kind==='ready'?history.data.revisions[0]?.revisionNumber:undefined}})}>
      <Field name="selectedCandidateBetId" label="Revised selected bet" value={decision.selectedCandidateBetId} required choices={decision.bets.map(bet=>({id:bet.id,label:bet.title}))}/>
      <Field name="rationale" label="Revised rationale" value={decision.rationale} type="textarea" required/>
      <Field name="ownerOperatorId" label="Revision owner" value={decision.owner?.id} required choices={options.kind==='ready'?options.data.operators:[]}/>
      <Field name="confidence" label="Revision confidence" value={decision.confidence} required choices={[{id:'low',label:'Low'},{id:'medium',label:'Medium'},{id:'high',label:'High'}]}/>
      <Field name="reviewAt" label="Revision review date" type="date" required/>
      <Field name="reviewNote" label="Revision review note" type="textarea" required/>
      {decision.bets.length<2?<Field name="noViableAlternativeReason" label="No viable alternative reason" type="textarea" required/>:null}
      <p className="text-sm leading-6 text-penny-muted">Include a review note. Keeping the same calendar date completes that schedule. Choose a different date to schedule another check. Changing the selected bet returns the superseded roadmap item to Exploring and withdraws any public approval. Earlier commitments stay readable.</p>
    </LoopForm>
  </div>
 </section>
}
