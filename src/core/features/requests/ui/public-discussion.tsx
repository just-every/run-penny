import { useId } from 'react'
import type { PublicRequestComment, PublicRequestDetail } from '@/core/shared/api/public'
import { formatPublicDate } from '@/core/features/portal/ui/public-format'
import { PublicCard, PublicEmpty } from '@/core/features/portal/ui/public-primitives'
import { disclosureSummaryClass } from '@/core/ui/app/classes'
import { CommentComposer } from './comment-composer'

export function PublicDiscussion({request,canReply,onChange,hostOnly}:{
  request:PublicRequestDetail;canReply:boolean;onChange:()=>void;hostOnly?:boolean
}) {
  return <section className="mt-9" aria-labelledby="comments-heading">
    <h2 id="comments-heading" className="text-xl font-bold tracking-[-0.02em] text-penny-ink">Published comments</h2>
    <div className="mt-4 space-y-3">
      {request.comments.length===0 ? <PublicEmpty title="No published comments">Comments appear here after review.</PublicEmpty> : null}
      {request.comments.map(comment=><PublicCard key={comment.id} className="p-4 sm:p-5">
        <CommentThread comment={comment} slug={request.slug} canReply={canReply} onChange={onChange} hostOnly={hostOnly}/>
      </PublicCard>)}
    </div>
  </section>
}

function CommentThread({comment,slug,canReply,onChange,hostOnly}:{
  comment:PublicRequestDetail['comments'][number];slug:string;canReply:boolean;onChange:()=>void;hostOnly?:boolean
}) {
  const label=useId()
  return <article aria-labelledby={label}>
    <CommentBody comment={comment} label={label}/>
    {comment.replies?.length ? <ol aria-label="Replies" className="mt-4 list-none space-y-4 border-l-2 border-penny-line pl-3 sm:pl-5">
      {comment.replies.map(reply=><li key={reply.id}><CommentBody comment={reply}/></li>)}
    </ol> : null}
    {canReply ? <details className="group mt-3">
      <summary className={disclosureSummaryClass}>Reply</summary>
      <CommentComposer slug={slug} parentId={comment.id} onChange={onChange} hostOnly={hostOnly}/>
    </details> : null}
  </article>
}

function CommentBody({comment,label}:{comment:PublicRequestComment;label?:string}) {
  return <>
    <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
      <p className="break-words font-semibold text-penny-ink">{comment.author.displayName}</p>
      <time className="text-xs font-medium text-penny-muted" dateTime={comment.publishedAt}>{formatPublicDate(comment.publishedAt)}</time>{comment.edited?<span className="text-xs text-penny-muted">Edited</span>:null}
    </div>
    <p id={label} className="mt-2 break-words whitespace-pre-wrap text-sm leading-6 text-penny-ink">{comment.body}</p>
    {comment.images?.map(image=><img key={image.id} className="mt-3 max-w-full rounded-lg" src={`/api/public/attachments/${image.id}`} alt={image.filename}/>)}
  </>
}
