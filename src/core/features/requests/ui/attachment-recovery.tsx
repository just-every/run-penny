import { useState } from 'react'
import { fieldLabelClass, primaryButtonClass } from '@/core/ui/app/classes'
import { fieldClass } from '@/core/features/auth/client-mutations'
import { checkboxClass, checkRowClass, subformClass } from './form-classes'
import { actionMessage } from '@/core/shared/action-message'

export type PendingAttachment={id:string;original_filename:string;writing:number;comment_id:string|null}

export function AttachmentRecovery({upload,onRecovered}:{upload:PendingAttachment;onRecovered:()=>void}) {
 const [busy,setBusy]=useState(false),[message,setMessage]=useState(''),[released,setReleased]=useState(false)
 return <form className={`${subformClass} space-y-3`} onSubmit={async event=>{
  event.preventDefault();setBusy(true);setMessage('')
  const data=new FormData(event.currentTarget),file=data.get('file'),hasFile=file instanceof File&&file.size>0
  const uploadData=new FormData();if(hasFile)uploadData.set('file',file)
  try{
   if(upload.writing&&!released){
    const release=await fetch(`/api/operator/attachment-uploads/${upload.id}/release-writer`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({priorWriterStopped:data.get('stopped')==='on'})})
    if(!release.ok)throw new Error('Confirm the previous upload process is stopped before recovery.')
    setReleased(true)
   }
   const action=upload.comment_id?'discard':'recover'
   const response=await fetch(`/api/operator/attachment-uploads/${upload.id}/${action}`,{method:'POST',...(hasFile?{body:uploadData}:{headers:{'Content-Type':'application/json'},body:'{}'})})
   if(!response.ok)throw new Error(actionMessage(await response.json().catch(()=>null),response.status))
   onRecovered()
  }catch(error){setMessage(error instanceof Error?error.message:'Recovery failed')}finally{setBusy(false)}
 }}><p className="font-semibold text-penny-ink">Unfinished upload: {upload.original_filename}</p>
 {upload.writing&&!released?<label className={`${checkRowClass} items-start`}><input name="stopped" type="checkbox" required className={`${checkboxClass} mt-2.5`}/> I stopped the previous upload process and confirmed it can no longer write files.</label>:null}
 {upload.comment_id ? <p className="text-sm text-penny-muted">Discard the unfinished image so the author can submit the comment again.</p> : <>
  <label className={fieldLabelClass}>Original file (only if stored bytes are missing)<input name="file" type="file" className={fieldClass}/></label>
  <p className="text-sm text-penny-muted">Recovery verifies the original file’s size and fingerprint before completing its private metadata.</p>
 </>}
 <button className={primaryButtonClass} disabled={busy}>{upload.comment_id?'Discard unfinished image':'Verify and recover upload'}</button><p role="status" className="text-sm font-semibold text-penny-danger empty:hidden">{message}</p>
 </form>
}
