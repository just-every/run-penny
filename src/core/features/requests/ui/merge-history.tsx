import { useState, type ReactNode } from 'react'
import { formatOperatorDate, sourceLabel } from '@/core/app/ui/operator-format'
import { WorkspaceLink } from '@/core/features/workspace/ui/workspace-link'
import { disclosureSummaryClass, insetPanelClass, secondaryButtonClass, textLinkClass } from '@/core/ui/app/classes'
import type { MergeEvidence, RequestMerge } from '../request-context-rows'

function requestHref(id: string, slug: string) {
  return `/app/moderation?item=${encodeURIComponent(id)}#request-${encodeURIComponent(slug)}`
}

function RequestLink({ id, title, slug, current }: { id: string; title: string; slug: string; current: string }) {
  return id === current ? <strong>{title}</strong> : <WorkspaceLink href={requestHref(id,slug)} className={textLinkClass}>{title}</WorkspaceLink>
}

function MergeRow({ entry, current }: { entry: RequestMerge; current: string }) {
  return <li className="py-3">
    <RequestLink current={current} id={entry.sourceId} title={entry.sourceTitle} slug={entry.sourceSlug} /> merged into{' '}
    <RequestLink current={current} id={entry.targetId} title={entry.targetTitle} slug={entry.targetSlug} />
    {entry.sourceTitle === entry.targetTitle && <code className="break-all"> ({entry.targetSlug})</code>}
    <p className="text-penny-muted">{entry.sourceBoard} · <code className="select-all break-all">{entry.sourceSlug}</code></p>
    <p className="text-penny-muted"><time dateTime={entry.mergedAt} title={entry.mergedAt}>{formatOperatorDate(entry.mergedAt)}</time>
      {entry.unmergedAt && <span className="block">Reversed <time dateTime={entry.unmergedAt} title={entry.unmergedAt}>{formatOperatorDate(entry.unmergedAt)}</time></span>}
    </p>
    {entry.unmergedAt && !entry.hasStanceHistory && <p>This earlier merge may be missing evidence choices. Check the links in Feedback.</p>}
  </li>
}

function SplitSummary({ own, active }: { own: RequestMerge; active: RequestMerge[] }) {
  const counts = new Map([[own.canonicalTitle, 1]])
  for (const entry of active) counts.set(entry.sourceTitle, (counts.get(entry.sourceTitle) ?? 0) + 1)
  const label = (title: string, slug: string) => counts.get(title) === 1 ? title : `${title} (${slug})`
  const group = (title: string, slug: string, returning: boolean) => [label(title, slug), ...active
    .filter(entry => entry !== own && Boolean(entry.inRestoredGroup) === returning)
    .map(entry => label(entry.sourceTitle, entry.sourceSlug))].join(' · ')
  const votes = (n: number | null) => n === null ? null : `${n} ${n === 1 ? 'vote' : 'votes'}`
  return <div>
    <h4 className="font-bold">After unmerging</h4>
    <dl className="mt-2 grid gap-2 sm:grid-cols-2">
      <div><dt className="font-semibold">Restored group</dt><dd>{group(own.sourceTitle, own.sourceSlug, true)}
        <span className="block font-semibold">{votes(own.restoredVotes)}</span></dd></div>
      <div><dt className="font-semibold">Remaining group</dt><dd>{group(own.canonicalTitle, own.canonicalSlug, false)}
        <span className="block font-semibold">{votes(own.remainingVotes)}</span></dd></div>
    </dl>
    <p className="mt-2">Together now · {votes(own.groupVotes)}. Each voter counts once per group.</p>
    <p>Later evidence and notes on “{label(own.canonicalTitle, own.canonicalSlug)}” stay there.</p>
  </div>
}

function SourceEvidence({ items }: { items: MergeEvidence[] }) {
  if (!items.length) return null
  return <details>
    <summary className={disclosureSummaryClass}>Evidence linked directly here ({items.length})</summary>
    <ul className="divide-y divide-penny-line">
      {items.map(item => <li className="py-2" key={item.id}>
        <WorkspaceLink className={textLinkClass} href={`/app/feedback?item=${encodeURIComponent(item.id)}#evidence-${encodeURIComponent(item.id)}`}>
          {sourceLabel(item.sourceType, item.sourceLabel)} · {formatOperatorDate(item.observedAt)}
          {item.linkedRequests > 1 && <> · Shared by {item.linkedRequests} requests in this group</>}
        </WorkspaceLink>
        <span className="block">{item.stance === 'supporting' ? 'Supports' : item.stance === 'contradicting' ? 'Contradicts' : 'Check stance in Feedback'}</span>
      </li>)}
    </ul>
  </details>
}

interface Props {
  requestId: string
  history: RequestMerge[]
  evidence: MergeEvidence[]
  onUnmerge?: (mergeId: string, reviewedMergeIds: string[]) => Promise<string | null>
}

export function MergeHistory({ requestId, history, evidence, onUnmerge }: Props) {
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState<ReactNode>(null)
  if (!history.length) return null
  const active = history.filter(entry => !entry.unmergedAt)
  const reversed = history.filter(entry => entry.unmergedAt)
  const own = active.find(entry => entry.sourceId === requestId)
  const rows = (entries: RequestMerge[]) => <ul className="divide-y divide-penny-line">
    {entries.map(entry => <MergeRow key={entry.id} entry={entry} current={requestId} />)}
  </ul>

  async function undo(entry: RequestMerge) {
    if (busy || !onUnmerge) return
    setBusy(true)
    setMessage(null)
    const error = await onUnmerge(entry.id, active.map(row => row.id))
    setMessage(error ?? <>Unmerged “{entry.sourceTitle}” from “{entry.targetTitle}”. Compare Customer demand here and on{' '}
      <RequestLink current={requestId} id={entry.canonicalId} title={entry.canonicalTitle} slug={entry.canonicalSlug} />.
      Add an internal note explaining the correction.</>)
    setBusy(false)
  }

  return <section aria-label="Duplicate requests" className={`${insetPanelClass} my-5 max-w-3xl break-words p-4 text-sm leading-6 text-penny-ink`}>
    {active.length > 0 && <>
      <h3 className="font-bold">Duplicate requests</h3>
      {own
        ? <p>Votes and evidence count on <RequestLink current={requestId} id={own.canonicalId} title={own.canonicalTitle} slug={own.canonicalSlug} />.</p>
        : <p>Open a duplicate by title to review or reverse its merge. Each voter counts once here.</p>}
      {rows(own ? [own] : active)}
      {own && active.length > 1 && <details>
        <summary className={disclosureSummaryClass}>Other merges in this group ({active.length - 1})</summary>
        {rows(active.filter(entry => entry !== own))}
      </details>}
      {active.some(entry => !entry.hasStanceHistory) && <p>This group includes an earlier merge. Check Supports and Contradicts on both cards in Feedback after unmerging.</p>}
    </>}
    <SourceEvidence items={evidence} />
    {own && onUnmerge && <div className="space-y-3 border-t border-penny-line pt-3">
      <SplitSummary own={own} active={active} />
      <button type="button" className={secondaryButtonClass} disabled={busy} onClick={() => void undo(own)}>{busy ? 'Unmerging…' : 'Unmerge'}</button>
    </div>}
    {message && <p role="status" className="mt-2 font-semibold">{message}</p>}
    {reversed.length > 0 && <details>
      <summary className={disclosureSummaryClass}>Reversed merges ({reversed.length})</summary>
      {rows(reversed)}
    </details>}
  </section>
}
