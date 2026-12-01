import { publicLandingConfig } from '@/ext/config'
import { useHydrated } from '@/core/app/ui/hydrated'
import type {WidgetContext} from '../../requests/native-submission'
import { requesterMutation } from '../../requests/ui/requester-client'
import type { PublicMutationResult } from '../../requests/lifecycle-types'
import { SubmissionQuestions } from '../../submission-forms/ui/submission-questions'
import { readAnswerFields } from '../../submission-forms/questions'
import {SocialSignIn} from '../../auth/ui/social-signin'
import {pendingRequesterToken} from '../../auth/requester-pending'
import {hostRequesterName} from '@/core/features/auth/host-client'
import { RequestSuggestions } from './request-suggestions'
import { useEffect,useState } from 'react'
import { Link } from '@tanstack/react-router'
import type { PublicBoard } from '@/core/shared/api/public'
import { postJson, requesterStorageKey } from '@/core/features/auth/client-mutations'
import { buttonClass, fieldClass, fieldLabelClass, textLinkClass } from '@/core/features/portal/ui/portal-classes'
import type { PublicPortalContent } from './public-portal-layout'
import { PublicPortalLayout } from './public-portal-layout'
import { PublicCard } from './public-primitives'
import { PageTitle } from '@/core/ui/app/PageTitle'
import { usePublicResource } from './public-resource'
const h2Class='text-xl font-bold tracking-[-0.02em] text-penny-ink'
export function SubmitFeedbackPage({content}:{readonly content:PublicPortalContent}){
  return <PublicPortalLayout content={content}><SubmitFeedbackForm submissionGuidance={content.submissionGuidance} /></PublicPortalLayout>
}

export function SubmitFeedbackForm({widget,submissionGuidance=publicLandingConfig.submissionGuidance}:{submissionGuidance?:string;widget?:{context:WidgetContext;onBrowse:()=>void;onOpen:(slug:string)=>void}}){
  const hydrated=useHydrated()
  const [capabilities]=usePublicResource<{transport:string;testCustomers?:boolean}>('/api/auth/capabilities')
  const ready=capabilities.kind==='ready'&&capabilities.data.transport!=='unavailable'
  const [boards]=usePublicResource<PublicBoard[]>('/api/public/boards')
  const [identity,setIdentity]=useState<{token:string;displayName:string}|null>(null),[message,setMessage]=useState(''),[busy,setBusy]=useState(false),[submitted,setSubmitted]=useState<PublicMutationResult|null>(null),[selected,setSelected]=useState<{slug:string;title:string;action:'vote'|'follow'}|null>(null)
  const [title,setTitle]=useState(''),[boardSlug,setBoardSlug]=useState('')
  const postingBoards=boards.kind==='ready'?boards.data.filter(b=>b.postingPolicy==='requesters'):[]
  const postingClosed=boards.kind==='ready'&&postingBoards.length===0
  const showGuidance=Boolean(submissionGuidance)&&!selected&&!submitted&&!postingClosed&&(!widget||Boolean(identity))
  const selectedBoard=postingBoards.find(b=>b.slug===boardSlug)||(postingBoards.length===1?postingBoards[0]:undefined)
  const form=selectedBoard?.submissionForm
  const activeCategories=selectedBoard?.categories.filter(c=>!c.archived&&!selectedBoard.categories.find(p=>p.id===c.parentId)?.archived)??[]
  const hostOnly=Boolean(widget)
  const credentials=hostOnly?'omit':'same-origin'
  const [key,setKey]=useState(()=>crypto.randomUUID())
  useEffect(()=>{if(hostOnly)return;const token=localStorage.getItem(requesterStorageKey);if(token)void fetch('/api/public/identity/session',{headers:{Authorization:`Bearer ${token}`}}).then(async response=>{if(response.ok)setIdentity({token,...await response.json() as {displayName:string}});else localStorage.removeItem(requesterStorageKey)}).catch(()=>setMessage('Could not validate your session. Please retry.'))},[hostOnly])
  useEffect(()=>{const changed=()=>{const name=hostRequesterName();setIdentity(name?{token:'',displayName:name}:null)};changed();window.addEventListener('penny-requester-changed',changed);return ()=>window.removeEventListener('penny-requester-changed',changed)},[])
  return <div className="mx-auto max-w-2xl py-2 sm:py-6">
    {widget?<h2 id="submit-heading" className={h2Class}>Submit feedback</h2>:<PageTitle id="submit-heading" eyebrow="Feedback">Submit feedback</PageTitle>}
    {showGuidance ? <p id="submission-guidance" className="mt-4 break-words text-base leading-7 text-penny-ink">{submissionGuidance}</p> : null}
    {!ready&&!hostOnly?<p role="status" className="mt-5 text-sm text-penny-ink">{identity?'Email delivery is not configured. You can submit feedback with your verified session.':'Email verification is temporarily unavailable. You can browse published feedback; new visitors need verification before submitting.'}</p>:null}
    <PublicCard className="mt-8 p-5 sm:p-7">
      {selected?<><h2 className={h2Class}>{selected.action==='vote'?'Vote saved':'Following feedback'}</h2><p className="mt-3 leading-7 text-penny-ink">{selected.action==='vote'?'Your vote was added to':'You are following'} {selected.title}. No new feedback was submitted.</p>{widget?<button type="button" className={`${textLinkClass} mt-4 block min-h-11`} onClick={()=>widget.onOpen(selected.slug)}>View existing feedback</button>:<Link to="/portal/feedback/$requestSlug" params={{requestSlug:selected.slug}} className={`${textLinkClass} mt-4 flex min-h-11 w-fit items-center`}>View existing feedback</Link>}<button type="button" className={`${buttonClass} mt-2`} onClick={()=>{setSelected(null);setMessage('')}}>Start a new request</button></>:submitted?<><h2 className={h2Class}>{submitted.moderationState==='approved'?'Feedback is published':'Feedback is awaiting review'}</h2>
        {submitted.moderationState==='approved'?(widget?<button type="button" className={`${textLinkClass} mt-4 block min-h-11`} onClick={()=>widget.onOpen(submitted.slug)}>View published feedback</button>:<Link to="/portal/feedback/$requestSlug" params={{requestSlug:submitted.slug}} className={`${textLinkClass} mt-4 flex min-h-11 w-fit items-center`}>View published feedback</Link>):<>
          <p className="mt-3 leading-7 text-penny-ink">Your feedback and its original evidence were saved. An operator must approve customer-safe wording before it appears publicly.</p>
          {widget?<button type="button" className={`${textLinkClass} mt-4 block min-h-11`} onClick={widget.onBrowse}>Browse feedback</button>:<Link to="/portal/feedback/activity" className={`${textLinkClass} mt-4 flex min-h-11 w-fit items-center`}>Your feedback</Link>}
        </>}
        <button className={`${buttonClass} mt-2`} onClick={()=>{setSubmitted(null);setTitle('');setKey(crypto.randomUUID());setMessage('')}}>Submit another request</button></>:postingClosed?<><h2 className={h2Class}>Posting is closed</h2><p className="mt-3 leading-7 text-penny-ink">These boards accept posts from operators. You can vote on and follow published feedback, and comment where allowed.</p></>:identity?<>
        <p className="text-sm text-penny-muted">Verified as {identity.displayName}. Your vote is recorded when you submit.</p>
        <form aria-describedby={showGuidance?'submission-guidance':undefined} className="mt-5 space-y-5" onSubmit={async event=>{
          event.preventDefault()
          const data=new FormData(event.currentTarget)
          const submission={title:data.get('title'),description:data.get('description'),boardSlug:data.get('board'),
            categoryId:data.get('category')||null,proposedSolution:data.get('solution'),impactStatement:data.get('impact'),
            idempotencyKey:key,emailUpdates:data.get('updates')==='on',subscriptionVersion:selectedBoard?.subscriptionDisclosure?.version,widgetContext:widget?.context,formRevision:form?.revision,answers:form?readAnswerFields(data,form.questions):undefined}
          const file=data.get('attachment')
          setBusy(true)
          setMessage('')
          try{
            if(file instanceof File && file.size){
              const upload=new FormData()
              upload.set('submission',JSON.stringify(submission))
              upload.set('file',file)
              setSubmitted(await requesterMutation<PublicMutationResult>('/api/public/requests','POST',upload,hostOnly))
            } else {
              setSubmitted(await postJson<PublicMutationResult>('/api/public/requests',submission,identity.token,credentials))
            }
          }catch(error){setMessage(error instanceof Error?error.message:'Submission failed.')}finally{setBusy(false)}
        }}>
          <label className={fieldLabelClass}>Title<input name="title" value={title} onChange={e=>setTitle(e.target.value)} className={fieldClass} required maxLength={200}/></label>
          {title.trim().length>=2?<RequestSuggestions title={title} onOpen={widget?.onOpen} onSelected={(suggestion,action)=>{setSelected({slug:suggestion.slug,title:suggestion.title,action});setTitle('');setMessage('')}}/>:null}
          <label className={fieldLabelClass}>Problem description<textarea name="description" className={fieldClass} rows={5} required maxLength={10000}/></label>
          <label className={fieldLabelClass}>Board<select name="board" className={fieldClass} required value={selectedBoard?.slug??boardSlug} onChange={e=>setBoardSlug(e.target.value)}><option value="" disabled>Select a board</option>{postingBoards.map(board=><option key={board.slug} value={board.slug}>{board.name}</option>)}</select></label>
          {selectedBoard&&selectedBoard.categoryMode!=='off'?<label className={fieldLabelClass}>Category{selectedBoard.categoryMode==='optional'?' (optional)':''}<select key={selectedBoard.slug} name="category" className={fieldClass} required={selectedBoard.categoryMode==='required'} defaultValue=""><option value="">{selectedBoard.categoryMode==='required'?'Choose a category':'No category'}</option>{activeCategories.map(c=><option key={c.id} value={c.id}>{c.parentId?`${activeCategories.find(p=>p.id===c.parentId)?.name} / `:''}{c.name}</option>)}</select></label>:null}
          {form ? <SubmissionQuestions key={form.revision} questions={form.questions} /> : null}
          <label className={fieldLabelClass}>Proposed solution (optional)<textarea name="solution" className={fieldClass} rows={2} maxLength={5000}/></label>
          <label className={fieldLabelClass}>Impact (optional)<textarea name="impact" className={fieldClass} rows={2} maxLength={5000}/></label>
          <label className={fieldLabelClass}>Attachment (optional)<input name="attachment" type="file" accept="image/png,image/jpeg,image/gif,application/pdf" className={fieldClass}/></label><p className="text-sm text-penny-muted">{selectedBoard?.autoPublishes?'Images can appear with your feedback. Other files require review.':'Attachments stay private until approved.'} Maximum 10 MB.</p><label className="flex min-h-11 items-center gap-2 text-sm text-penny-ink"><input name="updates" type="checkbox" className="size-4 accent-penny-ink"/>Email me updates</label>
          {selectedBoard?.showVoters?<p className="text-sm leading-6 text-penny-ink">{selectedBoard.anonymousRequesters?'Your vote is listed publicly as Anonymous.':'Your display name is listed publicly among voters when you submit.'}</p>:null}
          {selectedBoard?.subscriptionDisclosure?.enabled?<p className="text-sm leading-6 text-penny-ink">{selectedBoard.subscriptionDisclosure.submission}</p>:null}
          <button className={buttonClass} disabled={!hydrated||busy||boards.kind!=='ready'||!key}>{busy?'Saving…':selectedBoard?.autoPublishes?'Submit feedback':'Send for review'}</button>
        </form></>:hostOnly?<p role="status">Reopen feedback from the host product to sign in.</p>:<>
        <h2 className={h2Class}>Verify your email first</h2><p className="mt-3 leading-7 text-penny-ink">A single-use verification link identifies your feedback. Your email stays private. Your display name can appear with published feedback.</p>
        {capabilities.kind==='ready'&&capabilities.data.testCustomers?<p className="mt-4 rounded-lg border border-penny-line p-4 text-sm leading-6 text-penny-ink">Penny Dev sends no email, so no verification link can arrive here. To act as a customer, sign in as an operator and add a test customer in <a href="/app/settings#settings-test-customers" className={textLinkClass}>Feedback settings</a>.</p>:
        <form className="mt-5 space-y-5" onSubmit={async event=>{event.preventDefault();const data=new FormData(event.currentTarget);setBusy(true);try{await postJson('/api/public/identity/email',{email:data.get('email'),displayName:data.get('displayName'),pendingToken:pendingRequesterToken()});setMessage('Check your email for a verification link; it expires after 30 minutes.')}catch(error){setMessage(error instanceof Error?error.message:'Verification failed.')}finally{setBusy(false)}}}>
          <label className={fieldLabelClass}>Display name<input name="displayName" className={fieldClass} required maxLength={160}/></label><label className={fieldLabelClass}>Email<input name="email" type="email" autoComplete="email" className={fieldClass} required maxLength={254}/></label><button className={buttonClass} disabled={!hydrated||!ready||busy}>{busy?'Requesting…':'Send verification link'}</button>
        </form>}<SocialSignIn/></>}
      <p role="status" className="mt-4 text-sm leading-6 text-penny-ink">{message}</p>
    </PublicCard>{!widget?<Link to="/" className={`${textLinkClass} mt-6 inline-flex min-h-11 items-center`}>Browse published feedback</Link>:null}
  </div>
}
