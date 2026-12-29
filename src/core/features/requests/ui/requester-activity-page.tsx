import { HydrationUnit } from '@/base/hydration/unit'
import { useEffect, useState } from 'react'
import { Link } from '@tanstack/react-router'
import { requesterHeaders } from '@/core/features/auth/client-mutations'
import { buttonClass, fieldClass, accentLinkClass, dataLabelClass, disclosureSummaryClass, fieldLabelClass, secondaryButtonClass, textLinkClass } from '@/core/features/portal/ui/portal-classes'
import { PageTitle } from '@/core/ui/app/PageTitle'
import { PublicPortalLayout } from '@/core/features/portal/ui/public-portal-layout'
import { PublicCard } from '@/core/features/portal/ui/public-primitives'
import { requesterMutation } from './requester-client'
import { ReleaseSubscription } from '@/core/features/releases/ui/release-subscription'
import { WeeklySummary } from '@/core/features/notifications/ui/weekly-summary'
import { takeReturnLinkFromAddress } from '@/core/features/portal/ui/customer-sign-in'
import { ReturnLinkCard } from '@/core/features/portal/ui/return-link'
import { requesterStorageKey } from '@/core/features/auth/client-mutations'
import type { OwnRequest } from '../activity-repository'

function requestLabel(request: OwnRequest) {
  if (request.withdrawnAt) return 'Withdrawn'
  if (request.moderationState === 'rejected') return 'Not published'
  if (request.moderationState === 'awaiting_review') return 'Awaiting review'
  return request.merged ? 'Merged' : 'Published'
}

interface OwnComment {id:string;slug:string;body:string;moderationState:string;rejectionReason:string|null}
interface OwnEdit {id:string;slug:string;title?:string;description?:string;body?:string;moderationState:string;rejectionReason:string|null}
interface Activity {edits:OwnEdit[];commentEdits:OwnEdit[];requests:OwnRequest[];votes:{slug:string;title:string|null;available:number}[];follows:{slug:string;title:string|null;mutedAt:string|null;available:number}[];comments:OwnComment[];returnLink?:boolean}
const h2Class = 'text-xl font-bold tracking-[-0.02em] text-penny-ink'
export function RequesterActivityPage() {
  const [activity,setActivity]=useState<Activity|null>(null),[message,setMessage]=useState('Post feedback or open your return link to see your feedback here.'),[revision,refresh]=useState(0),[emailMuted,setEmailMuted]=useState<boolean|null>(null)
  useEffect(()=>{if(revision===0)takeReturnLinkFromAddress();const headers=requesterHeaders();if(!Object.keys(headers).length){setActivity(null);return}
    void fetch('/api/public/requester/notifications',{headers}).then(async r=>{if(!r.ok)throw new Error('Email preferences unavailable.');setEmailMuted((await r.json() as {muted:boolean}).muted)}).catch(e=>setMessage(String(e.message)))
    void fetch('/api/public/requester/activity',{headers}).then(async r=>{if(!r.ok)throw new Error('This session has ended. Post feedback or open your return link to see your feedback here.');setActivity(await r.json() as Activity);if(revision===0)setMessage('')}).catch(e=>setMessage(String(e.message)))
  },[revision])
  useEffect(()=>{const changed=()=>refresh(v=>v+1);window.addEventListener('penny-requester-changed',changed);return ()=>window.removeEventListener('penny-requester-changed',changed)},[])
  async function act(path:string,method:string,body?:unknown){try{await requesterMutation(path,method,body);setMessage(path.endsWith('/withdraw')?'Request withdrawn. It is no longer public and its votes no longer count.':'Saved. Edits are reviewed before becoming public.');refresh(v=>v+1)}catch(e){setMessage(e instanceof Error?e.message:'Action failed.')}}
  return <PublicPortalLayout><HydrationUnit><section className="mx-auto max-w-3xl" aria-labelledby="activity-heading"><PageTitle id="activity-heading" eyebrow="Feedback">Your feedback</PageTitle><p role="status" className="my-4 text-sm text-penny-ink">{message}</p>{!activity?<Link to="/portal/feedback/new" className={`${accentLinkClass} inline-flex min-h-11 items-center`}>Post feedback</Link>:<>
    {activity.returnLink?<ReturnLinkCard token={localStorage.getItem(requesterStorageKey)??''}/>:<><PublicCard className="my-4 p-5"><h2 className={h2Class}>Email preferences</h2><p className="my-3 text-sm leading-6 text-penny-muted">Public replies and status updates for followed requests are gathered for one minute. Email is held overnight in the workspace’s timezone.</p>{emailMuted===null?<p className="text-sm text-penny-muted">Loading email preferences…</p>:<><p className="my-3 text-penny-ink">{emailMuted?'All requester email is muted.':'Updates for unmuted followed requests are enabled.'}</p><button className={secondaryButtonClass} onClick={()=>void act('/api/public/requester/notifications','PATCH',{muted:!emailMuted})}>{emailMuted?'Enable requester email':'Mute all requester email'}</button></>}</PublicCard>
    <ReleaseSubscription key={revision}/>
    <WeeklySummary key={revision}/></>}
    <h2 className={`mt-9 ${h2Class}`}>Requests</h2>{activity.requests.length===0?<p className="mt-3 text-penny-muted">You have not submitted feedback yet.</p>:null}
    {activity.requests.map(r=><PublicCard key={r.id} className="my-4 break-words p-5">
      <h3 className="font-bold text-penny-ink">{r.title}</h3>
      <p className={`my-2 ${dataLabelClass}`}>{requestLabel(r)} · {r.publicState.replaceAll('_',' ')}</p>
      {r.rejectionReason?<p className="text-sm text-penny-ink">Reason: {r.rejectionReason}</p>:null}
      {/* A later merge can change this destination. Follow the document redirect on click. */}
      {r.publicSlug ? <div>
        <Link to="/portal/feedback/$requestSlug" params={{requestSlug:r.publicSlug}} reloadDocument className={`${textLinkClass} inline-flex min-h-11 items-center text-sm`}>
          {r.merged ? `View “${r.publicTitle}”` : 'View published feedback'}
        </Link>
      </div> : null}
      {!r.withdrawnAt && !r.merged ? <details className="group mt-3 border-t border-penny-line pt-1"><summary className={disclosureSummaryClass}>Edit request</summary><form className="mt-3 space-y-3" onSubmit={e=>{e.preventDefault();const data=new FormData(e.currentTarget);void act(`/api/public/requests/${r.slug}`,'PATCH',{title:data.get('title'),description:data.get('description')})}}><label className={fieldLabelClass}>Title<input name="title" defaultValue={r.title} className={fieldClass} required/></label><label className={fieldLabelClass}>Description<textarea name="description" defaultValue={r.description} className={fieldClass} required/></label><button className={buttonClass}>Send edit for review</button></form></details> : null}
      {!r.withdrawnAt ? <button className={`${textLinkClass} mt-2 inline-flex min-h-11 items-center text-sm`} onClick={()=>void act(`/api/public/requests/${r.slug}/withdraw`,'POST',{})}>Withdraw request</button> : null}
      {r.moderationState==='rejected'?<Appeal onSend={body=>act(`/api/public/requests/${r.slug}/appeals`,'POST',{subjectType:'request',subjectId:r.id,body})}/>:null}
    </PublicCard>)}
    <h2 className={`mt-9 ${h2Class}`}>Votes</h2>{activity.votes.map(v=><p key={v.slug} className="my-2 flex flex-wrap items-center gap-x-4 break-words text-penny-ink">{v.available?<><a className={`${textLinkClass} inline-flex min-h-11 items-center`} href={`/portal/feedback/${v.slug}`}>{v.title??v.slug}</a> <button className={`${textLinkClass} min-h-11 text-sm`} onClick={()=>void act(`/api/public/requests/${v.slug}/vote`,'DELETE')}>Remove vote</button></>:<>Feedback you voted on is no longer public</>}</p>)}
    <h2 className={`mt-9 ${h2Class}`}>Following</h2>{activity.follows.map(f=><PublicCard key={f.slug} className="my-3 p-4">{f.available?<a className={`${textLinkClass} inline-flex min-h-11 items-center break-words`} href={`/portal/feedback/${f.slug}`}>{f.title??f.slug}</a>:<p className="break-words text-penny-ink">Feedback you followed is no longer public</p>}<div className="flex flex-wrap gap-x-5"><button className={`${textLinkClass} min-h-11 text-sm`} onClick={()=>void act(`/api/public/requests/${f.slug}/follow`,'DELETE')}>Unfollow</button><button className={`${textLinkClass} min-h-11 text-sm`} onClick={()=>void act(`/api/public/requests/${f.slug}/follow`,'PATCH',{muted:!f.mutedAt})}>{f.mutedAt?'Unmute updates':'Mute updates'}</button></div></PublicCard>)}
    <h2 className={`mt-9 ${h2Class}`}>Comments</h2>{activity.comments.map(c=><PublicCard key={c.id} className="my-3 p-5"><p className={dataLabelClass}>{c.moderationState.replaceAll('_',' ')}</p><p className="my-3 text-penny-ink">{c.body}</p>{c.rejectionReason?<p className="text-sm text-penny-ink">Reason: {c.rejectionReason}</p>:null}<form onSubmit={e=>{e.preventDefault();void act(`/api/public/comments/${c.id}`,'PATCH',{body:new FormData(e.currentTarget).get('body')})}}><label className={fieldLabelClass}>Edit comment<textarea name="body" required className={fieldClass} defaultValue={c.body}/></label><button className={`${buttonClass} mt-3`}>Send comment edit for review</button></form>{c.moderationState==='rejected'?<Appeal onSend={body=>act(`/api/public/requests/${c.slug}/appeals`,'POST',{subjectType:'comment',subjectId:c.id,body})}/>:null}</PublicCard>)}
    <h2 className={`mt-9 ${h2Class}`}>Submitted edits</h2>{[...activity.edits.map(e=>({...e,subjectType:'request_edit'})),...activity.commentEdits.map(e=>({...e,subjectType:'comment_edit'}))].map(e=><PublicCard key={e.id} className="my-3 p-5"><h3 className="font-bold text-penny-ink">{e.title??'Comment edit'}</h3><p className={`my-2 ${dataLabelClass}`}>{e.moderationState.replaceAll('_',' ')}</p><p className="text-penny-ink">{e.description??e.body}</p>{e.rejectionReason?<><p className="mt-2 text-sm text-penny-ink">Reason: {e.rejectionReason}</p><Appeal onSend={body=>act(`/api/public/requests/${e.slug}/appeals`,'POST',{subjectType:e.subjectType,subjectId:e.id,body})}/></>:null}</PublicCard>)}
  </>}</section></HydrationUnit></PublicPortalLayout>
}
function Appeal({onSend}:{onSend:(body:string)=>Promise<void>}){return <form className="mt-4" onSubmit={e=>{e.preventDefault();void onSend(String(new FormData(e.currentTarget).get('body')))}}><label className={fieldLabelClass}>Ask for another review<textarea name="body" required className={fieldClass}/></label><button className={`${buttonClass} mt-3`}>Send appeal</button></form>}
