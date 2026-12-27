import type { OperatorDecisionBrief } from '@/core/shared/api/operator'
import { disclosureSummaryClass } from '@/core/ui/app/classes'
import type { DecisionHistory, DecisionRevision } from '../history'
import { ReviewDate, ReviewRecordedAt } from './review-date'
import type { ReviewCalendar } from './review-calendar'
import { reviewHistory, savedSelection } from './review-history'

export function DecisionReviewHistory({ history, decision, calendar }: {
  history: DecisionHistory
  decision: OperatorDecisionBrief
  calendar: ReviewCalendar | undefined
}) {
  const { latest, notes, ordered } = reviewHistory(history)
  const current = history.revisions[0]
  const differentBet = current && current.selectedCandidateBetId !== decision.selectedCandidateBetId
  const differentDate = latest?.reviewAt && latest.reviewAt !== decision.reviewAt
  const heldButDue = decision.state === 'review_due' && notes.some(({ revision, date, before, problem, unchangedSince }) =>
    revision && unchangedSince && !problem && date === before && date === decision.reviewAt)
  const checkRecord = !ordered || differentBet || differentDate || heldButDue

  return <div className="space-y-4 break-words">
    {!current ? <p>No saved commitment is visible. Check the original selection and date with the owner.</p> : null}
    {checkRecord ? <div className="space-y-1 border-l-3 border-penny-copper pl-4">
      <h3 className="font-bold">Check the brief against its history</h3>
      {!ordered ? <p>There is a gap in the revisions or their recording times are unclear.</p> : null}
      {differentBet ? <p>The selected bet in the brief differs from revision {current.revisionNumber}.</p> : null}
      {differentDate ? <p>The last date in the history is <ReviewDate value={latest.reviewAt} calendar={calendar} />. The brief shows a different date.</p> : null}
      {heldButDue ? <p>A review kept this date and it has stayed the same. The brief still says Review due.</p> : null}
      <p>Reload the brief and confirm the records with the owner before acting.</p>
    </div> : null}

    {notes.length === 0 ? <p>No review notes are visible. A commitment alone does not show that a review took place.</p> : null}
    {notes.map(({ review, revision, date, before, problem, unchangedSince }) => (
      <article key={review.id} className="space-y-2 border-t border-penny-line pt-3">
        <h3 className="font-bold">Review note{revision ? ` · Revision ${revision.revisionNumber}` : ''}</h3>
        <ReviewRecordedAt value={review.createdAt} calendar={calendar} />
        <p className="whitespace-pre-wrap">{review.note}</p>
        {problem ? <p className="font-semibold">{problem} Confirm the review with the owner.</p> : null}
        {problem
          ? date ? <p>Recorded date · <ReviewDate value={date} calendar={calendar} /></p> : null
          : before === date
            ? <p>The revision kept <ReviewDate value={date} calendar={calendar} />. {unchangedSince && checkRecord ? 'The current record needs confirmation.' : 'This completed that review without scheduling another.'}</p>
            : <p>The review date changed from <ReviewDate value={before} calendar={calendar} /> to <ReviewDate value={date} calendar={calendar} />.</p>}
      </article>
    ))}
    {history.revisions.map(revision => <Commitment key={revision.id} revision={revision} calendar={calendar} />)}
  </div>
}

function Commitment({ revision, calendar }: { revision: DecisionRevision; calendar: ReviewCalendar | undefined }) {
  const { named, marked, agrees } = savedSelection(revision)
  return <div className="border-t border-penny-line pt-3">
    <h3 className="font-bold">Revision {revision.revisionNumber}</h3>
    <ReviewRecordedAt value={revision.createdAt} calendar={calendar} />
    <p className="mt-1">Selected bet · {named?.title ?? revision.selectedCandidateBetId}</p>
    {!agrees ? <p className="mt-1 font-semibold">Check this selection. The snapshot marks {marked.map(bet => bet.title).join(', ') || 'no bet'} as selected. Confirm the choice with the owner.</p> : null}
    <p className="mt-1">Review date at commitment · <ReviewDate value={revision.reviewAt} calendar={calendar} /></p>
    <details className="group">
      <summary className={disclosureSummaryClass}>Rationale and evidence for revision {revision.revisionNumber}</summary>
      <div className="space-y-3 pb-4">
        <p className="whitespace-pre-wrap text-sm leading-6">{revision.rationale}</p>
        <p className="text-sm text-penny-muted">Declined bets · {revision.bets.filter(bet => bet.disposition === 'declined').map(bet => bet.title).join(', ') || 'None recorded'}</p>
        <h4 className="text-sm font-bold">Evidence snapshot at commitment</h4>
        {revision.evidence.length === 0 ? <p>No evidence snapshot is visible for this revision.</p> : <ul className="space-y-3">{revision.evidence.map((item, index) => (
          <li key={index} className="border-l-2 border-penny-line pl-3">
            <p className="whitespace-pre-wrap text-sm">{item.wording}</p>
            <p className="mt-1 break-all text-xs text-penny-muted">{item.stance} · {revision.bets.find(bet => bet.candidateBetId === item.candidateBetId)?.title ?? item.candidateBetId} · evidence {item.evidenceId} · version {item.evidenceVersionId}</p>
          </li>
        ))}</ul>}
      </div>
    </details>
  </div>
}
