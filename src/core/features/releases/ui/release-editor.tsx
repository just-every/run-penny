import type { ReleaseRequestTarget } from '../request-targets'
import { statusLabel } from '@/core/features/requests/status-sql'
import { ReleaseLabelEditor } from './release-label-editor'
import type { PublicReleaseLabel } from '../rich-content'
import { useId,useState } from 'react'
import { ReleasePrivateTags } from './release-private-tags'
import { useOperatorResource } from '@/core/app/ui/operator-resource'
import { OperatorOptionsState } from '@/core/app/ui/operator-options-state'
import { choicePillClass, fieldLabelClass, inputClass, paperCardClass, primaryButtonClass } from '@/core/ui/app/classes'
import { IconDisc } from '@/core/ui/app/Icon'
import { operatorMutation } from '@/core/features/requests/ui/operator-client'
export interface ReleaseEditorValue {title:string;body:string;labelIds?:readonly string[];productIds?:readonly string[];releaseType:'new'|'improved'|'fixed';tagIds:readonly string[];targetIds:readonly string[];requestTargets?:readonly ReleaseRequestTarget[];markLinkedRequestsShipped?:boolean;publicationDate:string|null;setupUrl:string|null;authorOperatorId:string}
interface Options {requests:ReleaseRequestTarget[];products:PublicReleaseLabel[];labels:PublicReleaseLabel[];tags:{id:string;name:string}[];operators:{id:string;name:string}[];targets:{id:string;title:string;status:string}[]}
const fieldClass=`mt-2 ${inputClass}`,boxClass='size-4 shrink-0 accent-penny-ink'
export function ReleaseEditor({initial,slug,onSaved}:{initial?:ReleaseEditorValue;slug?:string;onSaved:()=>void}){
 const bodyLabel=useId()
 const [options,reload]=useOperatorResource<Options>('/api/operator/releases/options'),[message,setMessage]=useState(''),[busy,setBusy]=useState(false)
 return <form className={`${paperCardClass} space-y-5 p-5 sm:p-6`} onSubmit={async e=>{e.preventDefault();if(busy||options.kind!=='ready')return;const form=e.currentTarget,data=new FormData(form);setBusy(true);setMessage('');try{await operatorMutation(slug?`/api/operator/releases/${slug}`:'/api/operator/releases',{title:data.get('title'),body:data.get('body'),releaseType:data.get('releaseType'),publicationDate:data.get('publicationDate'),setupUrl:data.get('setupUrl'),authorOperatorId:data.get('authorOperatorId'),labelIds:data.getAll('labelIds'),productIds:data.getAll('productIds'),tagIds:data.getAll('tagIds'),targetIds:data.getAll('targetIds'),requestIds:data.getAll('requestIds'),markLinkedRequestsShipped:data.has('markLinkedRequestsShipped')},slug?'PATCH':'POST');setMessage('Release draft saved.');if(!slug)form.reset();onSaved()}catch(error){setMessage(error instanceof Error?error.message:'Could not save release.')}finally{setBusy(false)}}}>
 <div className="flex items-start gap-4 border-b border-penny-line pb-5 sm:gap-6"><IconDisc name={slug?'form':'plus'} size="section" /><div className="min-w-0 sm:pt-1.5"><h2 className="text-xl leading-[1.15] font-extrabold tracking-[-0.01em] text-penny-ink sm:text-2xl">{slug?'Edit release draft':'Create release draft'}</h2><p className="mt-1.5 text-[15px] leading-normal text-penny-muted sm:text-base">Use customer-safe wording. Internal decisions and recipient details stay private.</p></div></div>
 <label className={fieldLabelClass}>Title<input name="title" defaultValue={initial?.title} className={fieldClass}/></label>
 <div className="grid gap-4 sm:grid-cols-2"><label className={fieldLabelClass}>Type<select name="releaseType" defaultValue={initial?.releaseType??'new'} className={fieldClass}><option value="new">New</option><option value="improved">Improved</option><option value="fixed">Fixed</option></select></label><label className={fieldLabelClass}>Publication date<input type="date" name="publicationDate" required defaultValue={initial?.publicationDate??new Date().toISOString().slice(0,10)} className={fieldClass}/></label></div>
 <p className="text-sm text-penny-muted">The body supports Markdown. Use approved release images and YouTube or Vimeo video links. Raw HTML appears as text.</p><label className={fieldLabelClass}><span id={bodyLabel}>Body</span><textarea aria-labelledby={bodyLabel} name="body" rows={5} defaultValue={initial?.body} className={fieldClass}/></label><label className={fieldLabelClass}>Setup or usage URL (optional)<input type="url" name="setupUrl" defaultValue={initial?.setupUrl??''} className={fieldClass}/></label>
 {options.kind==='ready'?<><label className={fieldLabelClass}>Author<select name="authorOperatorId" required defaultValue={initial?.authorOperatorId} className={fieldClass}>{options.data.operators.map(o=><option key={o.id} value={o.id}>{o.name}</option>)}</select></label><ReleaseLabelEditor labels={options.data.labels} selected={initial?.labelIds} reload={reload}/><fieldset className="min-w-0"><legend className={fieldLabelClass}>Public products</legend><p className="mt-2 text-sm text-penny-muted">Select the product names to publish with this release. Unselected hierarchy names remain private.</p><div className="mt-2 space-y-2">{options.data.products.map(product=><label key={product.id} className={choicePillClass}><input className={boxClass} type="checkbox" name="productIds" value={product.id} defaultChecked={initial?.productIds?.includes(product.id)}/>{product.name}</label>)}</div></fieldset><ReleasePrivateTags tags={options.data.tags} selected={initial?.tagIds}/><fieldset className="min-w-0"><legend className={fieldLabelClass}>Roadmap targets</legend><div className="mt-1.5 space-y-2">{options.data.targets.length?options.data.targets.map(t=><label key={t.id} className={choicePillClass}><input className={boxClass} type="checkbox" name="targetIds" value={t.id} defaultChecked={initial?.targetIds.includes(t.id)}/><span className="min-w-0 break-words [overflow-wrap:anywhere]">{t.title} — {t.status.replaceAll('_',' ')}</span></label>):<p className="text-sm text-penny-muted">Approve a roadmap item and its request mappings to add a target.</p>}</div></fieldset><RequestTargets choices={options.data.requests} selected={initial?.requestTargets} markShipped={initial?.markLinkedRequestsShipped}/></>:<OperatorOptionsState state={options} loading="Loading release choices…" failure="Could not load release choices" reload={reload}/>}
 {message?<p role="status" className="break-words text-sm font-semibold text-penny-ink">{message}</p>:null}<button disabled={busy||options.kind!=='ready'} className={`${primaryButtonClass} w-full sm:w-auto`}>{busy?'Saving…':'Save draft'}</button></form>
}

function RequestTargets({choices,selected=[],markShipped=false}:{choices:ReleaseRequestTarget[];selected?:readonly ReleaseRequestTarget[];markShipped?:boolean}){
 const [query,setQuery]=useState('')
 const selectedIds=new Set(selected.map(request=>request.id))
 const requests=[...choices,...selected.filter(request=>!choices.some(choice=>choice.id===request.id))]
 const search=query.trim().toLowerCase()
 return <fieldset className="min-w-0 space-y-2">
  <legend className={fieldLabelClass}>Published requests</legend>
  {requests.length>0?<>
   <label className={fieldLabelClass}>Find a published request<input type="search" className={fieldClass} value={query} onChange={event=>setQuery(event.target.value)}/></label>
   <div className="max-h-64 space-y-2 overflow-auto px-1 py-1">
    {requests.map(request=><div key={request.id} hidden={Boolean(search)&&!request.title?.toLowerCase().includes(search)}>
     <label className={choicePillClass}><input className={boxClass} type="checkbox" name="requestIds" value={request.id} defaultChecked={selectedIds.has(request.id)}/>
      <span className="min-w-0 break-words [overflow-wrap:anywhere]">{request.title || 'Unavailable request'} — {request.status?statusLabel(request.status):'Unavailable'}</span>
     </label>
    </div>)}
   </div>
   {search&&!requests.some(request=>request.title?.toLowerCase().includes(search))?<p className="text-sm text-penny-muted">No matching requests.</p>:null}
   <label className={choicePillClass}><input className={boxClass} type="checkbox" name="markLinkedRequestsShipped" defaultChecked={markShipped}/>Mark linked requests Shipped</label>
   <p className="text-sm text-penny-muted">Changes take effect when this release publishes.</p>
  </>:<p className="text-sm text-penny-muted">Publish a request to link it to a release.</p>}
 </fieldset>
}
