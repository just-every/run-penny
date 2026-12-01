import { EvidenceSuggestions } from './evidence-suggestions'
import { EvidenceHistory } from './evidence-history'
import { InboxRequestSuggestions } from './inbox-request-suggestions'
import type { InboxRequestSuggestion } from '../../requests/suggestions'
import { useOperatorResource } from '@/core/app/ui/operator-resource'
import type { OperatorEvidenceCard } from '@/core/shared/api/operator'
import { Field,LoopForm,nullableForm,useLoopOptions } from '@/core/app/ui/loop-form'
import { disclosureSummaryClass } from '@/core/ui/app/classes'
import { DisclosureRow } from '@/core/ui/app/DisclosureRow'
export function EvidenceRecorder({onSaved}:{onSaved:()=>void}){
 const options=useLoopOptions()
 return <DisclosureRow icon="evidence" label="Record evidence" open className="mt-6 sm:mt-8"><h2 className="sr-only">Record new evidence</h2><LoopForm frame="none" title="New evidence" action="/api/operator/evidence" onSaved={onSaved} reset submit="Record evidence" transform={data=>({...Object.fromEntries([...data].filter(([key])=>!['suggestedRequestIds','betId','betStance'].includes(key)).map(([key,value])=>[key,value===''?null:value])),observedAt:new Date(String(data.get('observedAt'))).toISOString(),requestLinks:data.getAll('suggestedRequestIds').map(id=>({id,stance:'supporting'})),betLinks:data.get('betId')?[{id:data.get('betId'),stance:data.get('betStance')}]:[]})}><div className="grid gap-5 sm:grid-cols-2"><Field name="sourceType" label="Source" required choices={[{id:'sales_call',label:'Sales call'},{id:'support_conversation',label:'Support conversation'},{id:'interview',label:'Interview'},{id:'email',label:'Email'},{id:'free_text',label:'Free-text source'}]}/><Field name="sourceLabel" label="Source label (required for free text)"/></div><Field name="wording" label="Original wording" type="textarea" required/><div className="grid gap-5 sm:grid-cols-2"><div><Field name="observedAt" label="Observed time" type="datetime-local" required/><p className="mt-1 text-sm text-penny-muted">Required: when this evidence was observed, in your own time zone. Penny shows it in UTC.</p></div><Field name="namedSpeaker" label="Named speaker (optional)"/></div><Field name="boardSlug" label="Capture board (optional)" choices={options.kind==='ready'?options.data.boards:[]}/><Field name="accountId" label="Existing account (optional)" choices={options.kind==='ready'?options.data.accounts:[]}/><EvidenceSuggestions/><Field name="betId" label="Candidate bet (optional)" choices={options.kind==='ready'?options.data.bets:[]}/><Field name="betStance" label="Candidate bet stance" value="supporting" choices={[{id:'supporting',label:'Supports'},{id:'contradicting',label:'Contradicts'}]}/><Field name="releaseId" label="Linked release ID (optional)"/></LoopForm></DisclosureRow>
}
export function EvidenceActions({evidence,onSaved}:{evidence:OperatorEvidenceCard;onSaved:()=>void}){
 const options=useLoopOptions(),[links,reload]=useOperatorResource<{target:'request'|'bet';targetId:string;label:string;stance:string}[]>(`/api/operator/evidence/${evidence.id}/links`)
 const base=`/api/operator/evidence/${evidence.id}`
 const path=`${base}/request-suggestions`
 const [suggestions,reloadSuggestions]=useOperatorResource<InboxRequestSuggestion[]>(path)
 function linksChanged(){reload();reloadSuggestions();onSaved()}
 return <>
 <InboxRequestSuggestions path={path} state={suggestions} reload={reloadSuggestions} onSaved={linksChanged}/>
 <details className="group mt-4 border-t border-penny-line pt-1"><summary className={disclosureSummaryClass}>Review and link evidence</summary><div className="mt-2 space-y-3">
 <LoopForm title={evidence.reviewState==='reviewed'?'Return to unreviewed':'Mark reviewed'} action={`${base}/review`} onSaved={onSaved} transform={d=>({reviewed:evidence.reviewState!=='reviewed',reason:d.get('reason')||null})}>{evidence.reviewState!=='reviewed'?<Field name="reason" label="Review reason" required/>:<p className="text-sm">Return this item to the review inbox.</p>}</LoopForm>
 {(['request','bet'] as const).map(target=><LoopForm key={target} title={`Link to ${target==='bet'?'candidate bet':'request'}`} action={`${base}/links`} method="PUT" onSaved={target==='request'?linksChanged:()=>{reload();onSaved()}} transform={d=>({...Object.fromEntries(d),target})}><Field name="targetId" label={target==='bet'?'Candidate bet':'Request'} required choices={options.kind==='ready'?target==='bet'?options.data.bets:options.data.requests:[]}/><Field name="stance" label="Stance" value="supporting" choices={[{id:'supporting',label:'Supports'},{id:'contradicting',label:'Contradicts'}]} required/></LoopForm>)}
 {links.kind==='ready'?links.data.map(link=><LoopForm key={`${link.target}:${link.targetId}`} title={`${link.label} · ${link.stance}`} action={`${base}/links`} method="DELETE" submit="Unlink" onSaved={linksChanged} transform={()=>({target:link.target,targetId:link.targetId})}><span className="text-sm">The original evidence is preserved.</span></LoopForm>):null}
 <LoopForm title="Create request from evidence" action={`${base}/request`} onSaved={linksChanged} submit="Create request" reset><Field name="title" label="Request title" required/><Field name="description" label="Request description" required type="textarea"/><Field name="boardSlug" label="Board" required choices={options.kind==='ready'?options.data.boards:[]}/></LoopForm>
 <LoopForm title="Create decision from evidence" action={`${base}/decision`} onSaved={()=>{reload();onSaved()}} submit="Create decision" reset transform={nullableForm}><Field name="question" label="Decision question" required/><Field name="betTitle" label="Initial bet title" required/><Field name="approach" label="Approach" type="textarea" required/><Field name="ownerOperatorId" label="Owner" choices={options.kind==='ready'?options.data.operators:[]}/></LoopForm>
 </div></details>
 <EvidenceHistory id={evidence.id} onSaved={()=>{reloadSuggestions();onSaved()}} />
 </>
}
