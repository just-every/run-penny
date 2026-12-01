import { ReleaseLabelEditor } from './release-label-editor'
import type { PublicReleaseLabel } from '../rich-content'
import { useEffect, useId, useState, type FormEvent } from 'react'
import { ReleasePrivateTags } from './release-private-tags'
import { useOperatorResource } from '@/core/app/ui/operator-resource'
import { OperatorOptionsState } from '@/core/app/ui/operator-options-state'
import { choicePillClass, fieldLabelClass, inputClass, paperCardClass, primaryButtonClass } from '@/core/ui/app/classes'
import { IconDisc } from '@/core/ui/app/Icon'
import { operatorMutation } from '@/core/features/requests/ui/operator-client'
export interface ReleaseEditorValue {title:string;body:string;labelIds?:readonly string[];productIds?:readonly string[];releaseType:'new'|'improved'|'fixed';tagIds:readonly string[];targetIds:readonly string[];notifySubscribers?:boolean;publicationDate:string|null;setupUrl:string|null;authorOperatorId:string}
interface Options {products:PublicReleaseLabel[];labels:PublicReleaseLabel[];tags:{id:string;name:string}[];operators:{id:string;name:string}[];targets:{id:string;title:string;status:string}[]}
const fieldClass=`mt-2 ${inputClass}`,boxClass='size-4 shrink-0 accent-penny-ink'
export function ReleaseEditor({initial,slug,onSaved,onPublicationSettingsChange}:{
 initial?:ReleaseEditorValue
 slug?:string
 onSaved:()=>void
 onPublicationSettingsChange?:(changed:boolean)=>void
}){
 const bodyLabel=useId()
 const [targetIds,setTargetIds]=useState<readonly string[]>(initial?.targetIds??[])
 const [notifySubscribers,setNotifySubscribers]=useState(initial?.notifySubscribers??true)
 const [options,reload]=useOperatorResource<Options>('/api/operator/releases/options'),[message,setMessage]=useState(''),[busy,setBusy]=useState(false)
 const hasTargets=targetIds.length>0
 const savedTargets=initial?.targetIds??[]
 const targetsChanged=targetIds.length!==savedTargets.length||targetIds.some(id=>!savedTargets.includes(id))
 const settingsChanged=targetsChanged||(!hasTargets&&notifySubscribers!==(initial?.notifySubscribers??true))
 useEffect(()=>{onPublicationSettingsChange?.(settingsChanged)},[onPublicationSettingsChange,settingsChanged])

 function selectTarget(id:string,checked:boolean){
  setTargetIds(current=>checked?[...current,id]:current.filter(target=>target!==id))
 }

 async function save(event:FormEvent<HTMLFormElement>){
  event.preventDefault()
  if(busy||options.kind!=='ready')return
  const form=event.currentTarget,data=new FormData(form)
  setBusy(true)
  setMessage('')
  try{
   await operatorMutation(slug?`/api/operator/releases/${slug}`:'/api/operator/releases',{
    title:data.get('title'),body:data.get('body'),releaseType:data.get('releaseType'),
    publicationDate:data.get('publicationDate'),setupUrl:data.get('setupUrl'),authorOperatorId:data.get('authorOperatorId'),
    labelIds:data.getAll('labelIds'),productIds:data.getAll('productIds'),tagIds:data.getAll('tagIds'),targetIds,notifySubscribers,
   },slug?'PATCH':'POST')
   setMessage('Release draft saved.')
   if(!slug){form.reset();setTargetIds([]);setNotifySubscribers(true)}
   onSaved()
  }catch(error){
   setMessage(error instanceof Error?error.message:'Could not save release.')
  }finally{setBusy(false)}
 }

 const targets=options.kind==='ready'?options.data.targets:[]
 const unavailable=targetIds.filter(id=>!targets.some(target=>target.id===id))
 return <form className={`${paperCardClass} space-y-5 p-5 sm:p-6`} onSubmit={save}>
 <div className="flex items-start gap-4 border-b border-penny-line pb-5 sm:gap-6"><IconDisc name={slug?'form':'plus'} size="section" /><div className="min-w-0 sm:pt-1.5"><h2 className="text-xl leading-[1.15] font-extrabold tracking-[-0.01em] text-penny-ink sm:text-2xl">{slug?'Edit release draft':'Create release draft'}</h2><p className="mt-1.5 text-[15px] leading-normal text-penny-muted sm:text-base">Use customer-safe wording. Internal decisions and recipient details stay private.</p></div></div>
 <label className={fieldLabelClass}>Title<input name="title" defaultValue={initial?.title} className={fieldClass}/></label>
 <div className="grid gap-4 sm:grid-cols-2"><label className={fieldLabelClass}>Type<select name="releaseType" defaultValue={initial?.releaseType??'new'} className={fieldClass}><option value="new">New</option><option value="improved">Improved</option><option value="fixed">Fixed</option></select></label><label className={fieldLabelClass}>Publication date<input type="date" name="publicationDate" required defaultValue={initial?.publicationDate??new Date().toISOString().slice(0,10)} className={fieldClass}/></label></div>
 <p className="text-sm text-penny-muted">The body supports Markdown. Use approved release images and YouTube or Vimeo video links. Raw HTML appears as text.</p><label className={fieldLabelClass}><span id={bodyLabel}>Body</span><textarea aria-labelledby={bodyLabel} name="body" rows={5} defaultValue={initial?.body} className={fieldClass}/></label><label className={fieldLabelClass}>Setup or usage URL (optional)<input type="url" name="setupUrl" defaultValue={initial?.setupUrl??''} className={fieldClass}/></label>
 {options.kind==='ready'?<><label className={fieldLabelClass}>Author<select name="authorOperatorId" required defaultValue={initial?.authorOperatorId} className={fieldClass}>{options.data.operators.map(o=><option key={o.id} value={o.id}>{o.name}</option>)}</select></label><ReleaseLabelEditor labels={options.data.labels} selected={initial?.labelIds} reload={reload}/><fieldset className="min-w-0"><legend className={fieldLabelClass}>Public products</legend><p className="mt-2 text-sm text-penny-muted">Select the product names to publish with this release. Unselected hierarchy names remain private.</p><div className="mt-2 space-y-2">{options.data.products.map(product=><label key={product.id} className={choicePillClass}><input className={boxClass} type="checkbox" name="productIds" value={product.id} defaultChecked={initial?.productIds?.includes(product.id)}/>{product.name}</label>)}</div></fieldset><ReleasePrivateTags tags={options.data.tags} selected={initial?.tagIds} required={hasTargets}/><fieldset className="min-w-0">
 <legend className={fieldLabelClass}>Roadmap targets (optional)</legend>
 <p className="mt-2 text-sm text-penny-muted">Leave all targets unchecked to publish a standalone announcement.</p>
 <div className="mt-1.5 space-y-2">
  {targets.map(target=><label key={target.id} className={choicePillClass}>
   <input className={boxClass} type="checkbox" name="targetIds" value={target.id} checked={targetIds.includes(target.id)} onChange={event=>selectTarget(target.id,event.target.checked)}/>
   <span className="min-w-0 break-words [overflow-wrap:anywhere]">{target.title} — {target.status.replaceAll('_',' ')}</span>
  </label>)}
  {unavailable.map(id=><label key={id} className={choicePillClass}>
   <input className={boxClass} type="checkbox" name="targetIds" value={id} checked onChange={()=>selectTarget(id,false)}/>
   Unavailable roadmap target ({id})
  </label>)}
  {targets.length===0&&unavailable.length===0?<p className="text-sm text-penny-muted">Approve a roadmap item and its request mappings to add a target.</p>:null}
 </div></fieldset>
 {!hasTargets?<label className={choicePillClass}><input className={boxClass} type="checkbox" checked={notifySubscribers} onChange={event=>setNotifySubscribers(event.target.checked)}/>Notify subscribers</label>:null}</>:<OperatorOptionsState state={options} loading="Loading release choices…" failure="Could not load release choices" reload={reload}/>}
 {message?<p role="status" className="break-words text-sm font-semibold text-penny-ink">{message}</p>:null}<button disabled={busy||options.kind!=='ready'} className={`${primaryButtonClass} w-full sm:w-auto`}>{busy?'Saving…':'Save draft'}</button></form>
}
