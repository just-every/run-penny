import type { ReactNode } from 'react'
import type { ReceiptDetails, VoteDifference } from '../receipt-details'

type Pages = (props: { items: readonly VoteDifference[]; label: string; render: (item: VoteDifference) => ReactNode }) => ReactNode

/** What a person compares with the old product: vote totals post by post, repeated rows, and unmapped fields that held something. */
export function ReceiptDetailsSection({ voteTotals, duplicates, heldValues, Pages }: Partial<ReceiptDetails> & { Pages: Pages }) {
  return <>
    {voteTotals ? <section className="space-y-2" aria-label="Vote totals">
      <h4 className="font-bold text-penny-ink">Vote totals</h4>
      <p className="text-sm leading-6 text-penny-muted">{voteTotals.matched} of {voteTotals.posts} posts have the same total as the source.{voteTotals.different ? ` ${voteTotals.different} ${voteTotals.different === 1 ? 'differs' : 'differ'}${voteTotals.truncated ? `; the largest ${voteTotals.differences.length} are listed` : ''}.` : ''}</p>
      {voteTotals.differences.length ? <Pages items={voteTotals.differences} label="posts" render={item => <><span className="font-medium">{item.title}: {item.sourceTotal} in the source, {item.arrived} here</span><span className="text-penny-muted"> — {item.reason}.</span></>}/> : null}
    </section> : null}
    {duplicates?.length ? <p className="text-sm leading-6 text-penny-muted">{duplicates.map(item => `${item.count} repeated ${item.kind} ${item.count === 1 ? 'row' : 'rows'}`).join(', ')} in the saved files. Each record is taken once.</p> : null}
    {heldValues?.length ? <section className="space-y-2" aria-label="Kept only in the originals">
      <h4 className="font-bold text-penny-ink">Kept only in the originals</h4>
      <p className="break-words text-sm leading-6 text-penny-muted">{heldValues.map(item => `${item.kind} ${item.field} (${item.count})`).join(', ')}</p>
    </section> : null}
  </>
}
