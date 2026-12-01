import { useId, useRef, useState } from 'react'
import { LoopForm } from '@/core/app/ui/loop-form'
import { OperatorOptionsState } from '@/core/app/ui/operator-options-state'
import type { OperatorResourceState } from '@/core/app/ui/operator-resource'
import type { InboxRequestSuggestion } from '../../requests/suggestions'

export function InboxRequestSuggestions({path,state,reload,onSaved}:{
 path:string
 state:OperatorResourceState<InboxRequestSuggestion[]>
 reload:()=>void
 onSaved:()=>void
}){
 const headingId=useId()
 const heading=useRef<HTMLHeadingElement>(null)
 const [status,setStatus]=useState('')
 if(state.kind==='ready'&&!state.data.length&&!status)return null
 return <section className="mt-4 border-t border-penny-line pt-4" aria-labelledby={headingId}>
  <h3 ref={heading} id={headingId} tabIndex={-1} className="font-bold text-penny-ink">Suggested request links</h3>
  <p role="status" className="text-sm text-penny-muted">{status}</p>
  <OperatorOptionsState state={state} loading="Finding related requests…" failure="Could not load suggested request links." reload={reload}/>
  {state.kind==='ready'&&state.data.length>0?<ol className="mt-2 list-decimal space-y-3 pl-6">
   {state.data.map(request=><li key={request.id} className="min-w-0 break-words">
    <LoopForm frame="hidden" title={request.title} action={path} onSaved={()=>{
     setStatus(`Reviewed suggestion for ${request.title}.`)
     heading.current?.focus()
     onSaved()
    }} actions={[
     {id:'link',label:'Link',variant:'primary',transform:()=>({requestId:request.id,decision:'link'})},
     {id:'dismiss',label:'Dismiss',variant:'secondary',transform:()=>({requestId:request.id,decision:'dismiss'})},
    ]}>
     <p className="font-semibold text-penny-ink">{request.title}</p>
     <p className="mt-1 text-sm text-penny-muted">Matched terms: {request.matchedTerms.join(', ')}</p>
    </LoopForm>
   </li>)}
  </ol>:null}
 </section>
}
