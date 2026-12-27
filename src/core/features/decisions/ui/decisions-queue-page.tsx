import { Link, useSearch } from '@tanstack/react-router'
import type { OperatorDecisionListItem } from '@/core/shared/api/operator'
import { OperatorPageHeader } from '@/core/app/ui/operator-page-header'
import { useOperatorList, ListControls } from '@/core/features/workspace/ui/list-controls'
import { OperatorEmpty, OperatorResourceFailure, OperatorResourceLoading, OperatorResourceNotFound, OperatorSessionExpired } from '@/core/app/ui/operator-resource-state'
import { textLinkClass } from '@/core/ui/app/classes'
import { DecisionCreate } from './decision-actions'
import { DecisionRow } from './decision-row'
import { useReviewCalendar } from './review-calendar'
import { ReviewClock } from './review-date'

export function DecisionsQueuePage() {
  const { attention, status, q, tag, account, item } = useSearch({ from: '/app/decisions' })
  const [decisions, retry, page] = useOperatorList<OperatorDecisionListItem>('/api/operator/decisions')
  const visibleDecisions = decisions.kind === 'ready' && attention ? decisions.data.filter((decision) => decision.state === 'ready' || decision.state === 'review_due') : decisions.kind === 'ready' ? decisions.data : []
  const calendar = useReviewCalendar(visibleDecisions.length > 0)
  const empty = decisions.kind === 'ready' && visibleDecisions.length === 0
  const filtered = status || q || tag || account || item || (page && page.page > 1)
  return <>
    <OperatorPageHeader eyebrow="Decision queue" title="Make the trade-off visible before you commit." art={empty || decisions.kind === 'error' ? null : { note: 'Good decisions compound.' }}>
      {status === 'review_due'
        ? <>These decisions are marked due. <Link to="/app/decisions" search={{ status: 'committed' }} className={textLinkClass}>Check committed decisions</Link> for completed reviews and upcoming dates.</>
        : <><Link to="/app/decisions" search={{ status: 'review_due' }} className={textLinkClass}>See all due reviews</Link>. Committed includes both completed reviews and upcoming checks.</>}
      {' '}Open a brief to compare the selected bet and date with its history.
    </OperatorPageHeader>
    <ListControls page={page} entity="decisions" />
    <DecisionCreate onSaved={retry} />
    <section className="mt-4 space-y-4" aria-labelledby="decision-queue-heading">
      <h2 id="decision-queue-heading" className="sr-only">Decisions</h2>
      {attention ? <p className="text-base font-semibold text-penny-muted">Showing ready and review-due decisions.</p> : null}
      {decisions.kind === 'loading' ? <OperatorResourceLoading label="Loading decisions…" /> : null}
      {decisions.kind === 'session_expired' ? <OperatorSessionExpired /> : null}
      {decisions.kind === 'not_found' ? <OperatorResourceNotFound title="Decision queue unavailable">This workspace decisions route is not available.</OperatorResourceNotFound> : null}
      {decisions.kind === 'error' ? <OperatorResourceFailure title="We could not load decisions." status={decisions.status} message={decisions.message} onRetry={retry} /> : null}
      {empty && filtered ? <OperatorEmpty title="No decisions match this view."><Link className={textLinkClass} to="/app/decisions" search={{}}>See all decisions</Link> to check other states and dates.</OperatorEmpty> : null}
      {empty && !filtered ? <OperatorEmpty note="What do we build next?" title={attention ? 'No decisions need attention.' : 'No decisions have been recorded.'}>{attention ? 'Ready and review-due decisions will appear here.' : 'A decision appears when a product question is ready for accountable review.'}</OperatorEmpty> : null}
      {visibleDecisions.length > 0 ? <ReviewClock calendar={calendar} /> : null}
      {visibleDecisions.map(decision => <DecisionRow key={decision.slug} decision={decision} calendar={calendar} />)}
    </section>
  </>
}
