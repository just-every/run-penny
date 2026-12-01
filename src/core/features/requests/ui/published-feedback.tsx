import { useState, type FormEvent, type ReactNode } from 'react'
import { fieldClass } from '@/core/features/auth/client-mutations'
import { disclosureSummaryClass, fieldLabelClass, primaryButtonClass, textLinkClass } from '@/core/ui/app/classes'
import { useHydrated } from '@/core/app/ui/hydrated'
import { usePublicResource } from '@/core/features/portal/ui/public-resource'
import { categoryLabel, orderedCategories, type Category } from '../../categories/ui-types'
import { statusLabel } from '../status-sql'
import { publishedEditReasons, type PublishedEditReason } from '../published-edit-reasons'
import type { HeldContext } from './held-context'

type Act = (path: string, body: unknown, method?: string, inline?: boolean) => Promise<string | null>
const reasonLabels: Record<PublishedEditReason,string> = {
  wording_correction: 'Clarify wording',
  factual_correction: 'Correct a factual error',
  privacy_correction: 'Protect private information',
  category_correction: 'Correct the category',
  attachment_withdrawal: 'Withdraw the attachment',
}
export type PublishedFeedbackContext = Pick<HeldContext, 'attachments' | 'comments'> & {
  boardId: string
  categoryId: string | null
  publishedWording: { title: string; description: string } | null
  publishedStatusUpdates: { id: string; status: string; body: string; publishedAt: string }[]
  publishedEdits: { id: string; subject: string; subjectId: string; previousTitle: string | null; previousBody: string | null; previousCategory: string | null; editor: string; editedAt: string }[]
}

export function PublishedFeedback({ slug, context, act }: {slug: string; context: PublishedFeedbackContext; act: Act}) {
  const base = `/api/operator/requests/${slug}`
  const wording = context.publishedWording
  const files = context.attachments.filter(file => file.public_state === 'published' || file.publication_withdrawn_at)
  if (!wording && !context.publishedEdits.length) return null
  return <section className="space-y-4" aria-label="Published feedback">
    {wording ? <>
      <details className="group">
        <summary className={disclosureSummaryClass}>Edit published request</summary>
        <RequestWordingForm base={base} wording={wording} boardId={context.boardId} categoryId={context.categoryId} act={act}/>
      </details>
      {context.comments.filter(comment => comment.can_edit_published && comment.body !== undefined).map(comment =>
        <details key={comment.id} className="group">
          <summary className={disclosureSummaryClass}>Edit published comment by {comment.public_author_display_name ?? 'Customer'}</summary>
          <BodyForm path={`${base}/comments/${comment.id}`} label="Comment wording" body={comment.body ?? ''} act={act}/>
        </details>
      )}
      {context.publishedStatusUpdates.map(update => <details key={update.id} className="group">
        <summary className={disclosureSummaryClass}>Edit status update · {statusLabel(update.status)} · <EditDate value={update.publishedAt}/></summary>
        <BodyForm path={`${base}/status-updates/${update.id}`} label="Status update wording" body={update.body} act={act}/>
      </details>)}
    </> : null}
    {files.length ? <section aria-label="Published and withdrawn attachments" className="space-y-3">
      <h3 className="font-bold text-penny-ink">Attachments</h3>
      {files.map(file => <div key={file.id} className="space-y-2">
        <a className={`${textLinkClass} break-words`} href={`/api/operator/attachments/${file.id}`}>{file.original_filename}</a>
        {file.publication_withdrawn_at ? <p className="text-sm text-penny-muted">Withdrawn from the portal</p> : wording ?
          <CorrectionForm save={data => act(`${base}/attachments/${file.id}/withdraw`,{reason:data.get('reason')},'POST',true)}
            reasons={['attachment_withdrawal','privacy_correction','factual_correction']} button="Withdraw attachment"/> : null}
      </div>)}
    </section> : null}
    {context.publishedEdits.length ? <details className="group">
      <summary className={disclosureSummaryClass}>Published feedback history</summary>
      <ol className="space-y-3">
        {context.publishedEdits.map(edit => <li key={edit.id} className="rounded-lg border border-penny-line p-3 text-sm break-words">
          <p className="font-semibold text-penny-ink">{edit.subject} · {edit.editor} · <EditDate value={edit.editedAt}/></p>
          {edit.previousTitle !== null ? <p className="mt-2 font-semibold">{edit.previousTitle}</p> : null}
          {edit.previousBody !== null ? <p className="mt-1 whitespace-pre-wrap">{edit.previousBody}</p> : null}
          {edit.subject === 'Request' ? <p className="mt-1 text-penny-muted">Category · {edit.previousCategory ?? 'None'}</p> : null}
        </li>)}
      </ol>
    </details> : null}
  </section>
}

function RequestWordingForm({ base, wording, boardId, categoryId, act }: {
  base: string; wording: NonNullable<PublishedFeedbackContext['publishedWording']>; boardId: string; categoryId: string | null; act: Act
}) {
  const [catalog] = usePublicResource<{categories:Category[]}>('/api/operator/catalog/settings')
  const categories = catalog.kind === 'ready' ? catalog.data.categories.filter(category => category.board_id === boardId) : []
  const choices = orderedCategories(categories).filter(category => category.id === categoryId ||
    (!category.archived_at && !category.merged_into_category_id && !categories.find(parent => parent.id === category.parent_id)?.archived_at))
  return <CorrectionForm button="Save request correction" reasons={publishedEditReasons.slice(0,4)} save={data => {
    const category = data.get('category')
    return act(base,{title:data.get('title'),description:data.get('description'),reason:data.get('reason'),
      ...(category === null ? {} : {categoryId:category || null})},'PATCH',true)
  }}>
    <label className={fieldLabelClass}>Published title<input name="title" className={fieldClass} defaultValue={wording.title} maxLength={280} required/></label>
    <label className={fieldLabelClass}>Published description<textarea name="description" className={fieldClass} rows={4} maxLength={20000} defaultValue={wording.description} required/></label>
    {catalog.kind === 'ready' ? <label className={fieldLabelClass}>Published category<select name="category" className={fieldClass} defaultValue={categoryId ?? ''} key={categoryId ?? ''}>
      <option value="">No category</option>
      {choices.map(category => <option key={category.id} value={category.id}>{categoryLabel(category,categories)}{category.archived_at ? ' (archived)' : ''}</option>)}
    </select></label> : catalog.kind === 'error' ? <p role="alert" className="text-sm text-penny-danger">Could not load categories.</p> : null}
  </CorrectionForm>
}

function BodyForm({path,label,body,act}:{path:string;label:string;body:string;act:Act}) {
  return <CorrectionForm button="Save wording correction" save={data => act(path,{body:data.get('body'),reason:data.get('reason')},'PATCH',true)}>
    <label className={fieldLabelClass}>{label}<textarea name="body" className={fieldClass} defaultValue={body} rows={3} maxLength={20000} required/></label>
  </CorrectionForm>
}

function CorrectionForm({ button, save, children, reasons = publishedEditReasons.slice(0,3) }: {
  button: string; save: (data: FormData) => Promise<string | null>; children?: ReactNode; reasons?: readonly PublishedEditReason[]
}) {
  const hydrated = useHydrated()
  const [pending,setPending] = useState(false), [error,setError] = useState<string | null>(null)
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (pending || !hydrated) return
    const data = new FormData(event.currentTarget)
    setPending(true)
    setError(null)
    try { setError(await save(data)) } finally { setPending(false) }
  }
  return <form className="space-y-3 py-2" onSubmit={submit}>
    {children}
    <label className={fieldLabelClass}>Reason<select name="reason" className={fieldClass}>
      {reasons.map(reason => <option key={reason} value={reason}>{reasonLabels[reason]}</option>)}
    </select></label>
    {error ? <p role="alert" className="text-sm text-penny-danger">{error}</p> : null}
    <button className={primaryButtonClass} disabled={pending || !hydrated}>{button}</button>
  </form>
}

function EditDate({value}:{value:string}) {
  return <time dateTime={value}>{value.slice(0,10)} {value.slice(11,19)} UTC</time>
}
