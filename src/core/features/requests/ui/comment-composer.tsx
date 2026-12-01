import { useState, type FormEvent } from 'react'
import { requesterHeaders } from '@/core/features/auth/client-mutations'
import { actionMessage } from '@/core/shared/action-message'
import { useHydrated } from '@/core/app/ui/hydrated'
import { buttonClass, fieldClass, fieldLabelClass } from '@/core/features/portal/ui/portal-classes'

export function CommentComposer({ slug, parentId, operator=false, onChange, hostOnly=false, autoPublishes=false }: {
  slug:string; parentId?:string; operator?:boolean; onChange?:()=>void; hostOnly?:boolean; autoPublishes?:boolean
}) {
  const [busy,setBusy]=useState(false),[message,setMessage]=useState('')
  const hydrated=useHydrated()
  const noun=parentId?'reply':'comment'
  async function submit(event:FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const form=event.currentTarget,data=new FormData(form)
    const file=data.get('file'),hasImage=file instanceof File && file.name!==''
    if (parentId) data.set('parentId',parentId)
    setBusy(true)
    setMessage('')
    try {
      const response=await fetch(`/api/${operator?'operator':'public'}/requests/${slug}/comments`,{
        method:'POST',
        credentials:hostOnly?'omit':'same-origin',
        headers:{...(operator?{}:requesterHeaders(hostOnly)),...(hasImage?{}:{'Content-Type':'application/json'})},
        body:hasImage?data:JSON.stringify({body:data.get('body'),parentId}),
      })
      if(!response.ok)throw new Error(actionMessage(await response.json().catch(()=>null),response.status))
      const result=await response.json() as {moderationState?:string}
      form.reset()
      setMessage(operator?`Your ${noun} is public.`:result.moderationState==='approved'?`Your ${noun} is published.`:`Your ${noun} is awaiting review.`)
      onChange?.()
    }catch(error){
      setMessage(error instanceof Error?error.message:`Could not send your ${noun}.`)
    }finally{
      setBusy(false)
    }
  }
  const title=parentId?'Write a reply':operator?'Operator comment':'Add a comment'
  return <form className="min-w-0 space-y-3 border-t border-penny-line pt-4" onSubmit={submit} aria-busy={busy}>
    <label className={fieldLabelClass}>{title}<textarea name="body" required maxLength={20000} rows={3} className={fieldClass}/></label>
    <label className={fieldLabelClass}>Image (optional)<input name="file" type="file" accept="image/png,image/jpeg,image/gif" className={`${fieldClass} max-w-full`}/></label>
    <button className={buttonClass} disabled={busy||!hydrated}>{operator?`Post public ${noun}`:autoPublishes?`Post ${noun}`:`Send ${noun} for review`}</button>
    <p role="status" className="text-sm leading-6 text-penny-ink empty:hidden">{message}</p>
  </form>
}
