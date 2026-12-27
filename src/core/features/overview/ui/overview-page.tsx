import {AgingPanel} from '../../triage/aging-panel'
import { ListControls } from '@/core/features/workspace/ui/list-controls'
import { Link, useLocation } from '@tanstack/react-router'
import type { WorkspaceOverviewDto } from '@/core/features/workspace/overview-dto'
import { OperatorPageHeader } from '@/core/app/ui/operator-page-header'
import { useOperatorResource } from '@/core/app/ui/operator-resource'
import { OperatorResourceFailure, OperatorResourceLoading, OperatorResourceNotFound, OperatorSessionExpired } from '@/core/app/ui/operator-resource-state'
import { OperatorCard } from '@/core/app/ui/operator-primitives'
import { accentLinkClass, primaryButtonClass } from '@/core/ui/app/classes'
import { SectionHeading } from '@/core/ui/app/SectionHeading'
import { AttentionLink } from './overview-parts'
import { LoopHealth } from './loop-health'
import { DecisionsSection, EvidenceSection, ReleasesSection, RoadmapSection } from './overview-sections'

export function OverviewPage() {
  const { searchStr, hash } = useLocation()
  const [overview, retry] = useOperatorResource<WorkspaceOverviewDto>(`/api/operator/overview${searchStr}`)
  const data = overview.kind === 'ready' ? overview.data : null
  const firstFeedback = data?.hasCompanyFeedbackBoard && !searchStr && !hash
    && data.loopHealth.ownership.total === 0 && !Object.values(data.counts).some(Boolean)

  return (
    <>
      <OperatorPageHeader
        eyebrow="Overview"
        title="Customer feedback"
        art={data ? { note: 'From feedback to progress.' } : null}
        action={firstFeedback ? <Link to="/" className={primaryButtonClass}>Open feedback board</Link> : undefined}
      >
        {firstFeedback
          ? 'Share your feedback board with customers. New requests will appear here for review.'
          : 'Review customer requests and see what’s planned or shipped.'}
      </OperatorPageHeader>
      {overview.kind === 'error' ? <ListControls entity="overview" page={null} /> : null}
      <div className="mt-6 sm:mt-8">
        {overview.kind === 'loading' ? <OperatorResourceLoading label="Loading your operator overview…" /> : null}
        {overview.kind === 'session_expired' ? <OperatorSessionExpired /> : null}
        {overview.kind === 'not_found' ? <OperatorResourceNotFound title="Operator overview unavailable">The workspace overview could not be found.</OperatorResourceNotFound> : null}
        {overview.kind === 'error' ? <OperatorResourceFailure title="We could not load the operator overview." status={overview.status} message={overview.message} onRetry={retry} /> : null}
        {data && !firstFeedback ? <OverviewContent overview={data} /> : null}
      </div>
    </>
  )
}

function OverviewContent({ overview }: { readonly overview: WorkspaceOverviewDto }) {
  return (
    <div className="space-y-10">
      <AttentionSection overview={overview} />
      <ListControls entity="overview" page={overview.pagination} />
      <LoopHealth health={overview.loopHealth} subscriberMailWaitsForPostalAddress={overview.subscriberMailWaitsForPostalAddress} />
      {overview.customerMail && overview.customerMail !== 'ready' ? <CustomerPostingFact social={overview.customerSocialSignIn === true} /> : null}
      <AgingPanel/>
      <div className="grid min-w-0 grid-cols-1 gap-x-8 gap-y-10 lg:grid-cols-2">
        <DecisionsSection decisions={overview.decisions} />
        <EvidenceSection evidence={overview.unreviewedEvidence} />
        <RoadmapSection items={overview.roadmap} />
        <ReleasesSection releases={overview.recentReleases} />
      </div>
    </div>
  )
}

function CustomerPostingFact({ social }: { readonly social: boolean }) {
  return (
    <section aria-labelledby="overview-customer-posting">
      <SectionHeading id="overview-customer-posting" title="Customer posting">
        Customers get a private link to return to their feedback. Requests wait for review before they appear on the board.
        {social ? ' Customers can also sign in with Google or GitHub.' : ''}
      </SectionHeading>
    </section>
  )
}

function AttentionSection({ overview }: { readonly overview: WorkspaceOverviewDto }) {
  const ready = overview.counts.readyDecisions
  const reviewDue = overview.counts.reviewDueDecisions
  const total = overview.counts.moderation + overview.counts.comments + overview.counts.evidence + ready + reviewDue + overview.counts.updates + overview.counts.shipped

  return (
    <section aria-labelledby="overview-attention">
      <SectionHeading id="overview-attention" title="Needs you">
        Take the next action on feedback, decisions and delivery.
        {reviewDue > 0 ? <> Decision counts open the full queue. <Link to="/app/decisions" search={{ status: 'review_due' }} className={accentLinkClass}>See all due reviews</Link>.</> : null}
      </SectionHeading>
      <ul className="mt-4 grid min-w-0 list-none gap-4 p-0">
        {overview.counts.moderation > 0 ? <AttentionLink to="/app/moderation" icon="moderation" count={overview.counts.moderation} singular="request awaiting moderation" plural="requests awaiting moderation" /> : null}
        {overview.counts.comments > 0 ? <AttentionLink to="/app/moderation" icon="moderation" count={overview.counts.comments} singular="comment awaiting review" plural="comments awaiting review" /> : null}
        {overview.counts.evidence > 0 ? <AttentionLink to="/app/feedback" icon="evidence" count={overview.counts.evidence} singular="unreviewed evidence item" plural="unreviewed evidence items" /> : null}
        {ready > 0 ? <AttentionLink to="/app/decisions" icon="decisions" count={ready} singular="ready decision" plural="ready decisions" /> : null}
        {reviewDue > 0 ? <AttentionLink to="/app/decisions" icon="decisions" count={reviewDue} singular="decision due for review" plural="decisions due for review" /> : null}
        {overview.counts.updates > 0 ? <AttentionLink to="/app/roadmap" icon="roadmap" count={overview.counts.updates} singular="unpublished status update" plural="unpublished status updates" /> : null}
        {overview.counts.shipped > 0 ? <AttentionLink to="/app/releases" icon="releases" count={overview.counts.shipped} singular="Shipped item without a published release" plural="Shipped items without a published release" /> : null}
      </ul>
      {total === 0 ? (
        <OperatorCard className="mt-4 p-5 sm:p-6">
          <h3 className="text-lg font-bold text-penny-ink">Nothing needs your attention.</h3>
          <p className="mt-2 text-base">{overview.boardCount === 0 ? <Link to="/app/settings" hash="create-board" className={accentLinkClass}>Create a board to collect feedback.</Link> : <Link to="/app/feedback" className={accentLinkClass}>Record evidence to inform your next decision.</Link>}</p>
        </OperatorCard>
      ) : null}
    </section>
  )
}
