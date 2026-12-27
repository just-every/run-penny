import type { OperatorDecisionBrief } from '@/core/shared/api/operator'
import { disclosureSummaryClass } from '@/core/ui/app/classes'
import type { DecisionHistory, DecisionRevision } from '../history'
import { ReviewDate, ReviewRecordedAt, SavedReviewTime } from './review-date'
import { compareReviewDates, datesAgree, type ReviewCalendar, type ReviewDateChange } from './review-calendar'
import { reviewHistory, savedSelection } from './review-history'

export function DecisionReviewHistory({ history, decision, calendar }: {
  history: DecisionHistory
  decision: OperatorDecisionBrief
  calendar: ReviewCalendar | undefined
}) {
  const { latest, notes, commitments, ordered } = reviewHistory(history)
  const current = history.revisions[0]
  const differentBet = current && current.selectedCandidateBetId !== decision.selectedCandidateBetId
  const briefComparison = latest && compareReviewDates(latest.reviewAt, decision.reviewAt)
  const laterRevision = ordered && latest && 'revisionNumber' in latest && notes.length > 0
    && !notes.some(note => note.revision === latest) ? latest : undefined
  const keptButDue = decision.state === 'review_due' && datesAgree(briefComparison) && notes.some(({ revision, change, problem, unchangedSince }) =>
    revision && unchangedSince && !problem && datesAgree(change))
  const checkRecord = !ordered || differentBet || (latest && !datesAgree(briefComparison)) || keptButDue

  return <div className="space-y-4 break-words">
    {!current ? <p>No saved commitment is visible. Check the original selection and date with the owner.</p> : null}
    {laterRevision ? <p><strong>Revision {laterRevision.revisionNumber}</strong> is the latest entry. It appears below the notes and has no linked review note.</p> : null}
    {latest && decision.reviewAt && briefComparison === 'equivalent' ? <p>
      The brief (<SavedReviewTime value={decision.reviewAt} />) and the latest history entry (<SavedReviewTime value={latest.reviewAt} />) show the same instant.
    </p> : null}
    {checkRecord ? <div className="space-y-1 border-l-3 border-penny-copper pl-4">
      <h3 className="font-bold">Check the brief against its history</h3>
      {!ordered ? <p>There is a gap in the revisions or their recording times are unclear.</p> : null}
      {differentBet ? <p>The selected bet in the brief differs from revision {current.revisionNumber}.</p> : null}
      {latest && !datesAgree(briefComparison) ? <>
        <p>{briefComparison === 'unknown' ? 'The review dates cannot be compared.' : 'The review dates disagree.'}</p>
        <p>Latest in history · <ReviewDate value={latest.reviewAt} calendar={calendar} /></p>
        <p>Brief · <ReviewDate value={decision.reviewAt} calendar={calendar} /></p>
      </> : null}
      {keptButDue ? <p>A linked revision kept the review date in place. The brief is still marked Review due.</p> : null}
      <p>Reload the brief and confirm the records with the owner before acting.</p>
    </div> : null}

    {notes.length === 0 ? <p>No review notes are visible. A commitment alone does not show that a review took place.</p> : null}
    {notes.map(note => (
      <article key={note.review.id} className="space-y-2 border-t border-penny-line pt-3">
        <h3 className="font-bold">Review note{note.revision ? ` · Revision ${note.revision.revisionNumber}` : ''}</h3>
        <ReviewRecordedAt value={note.review.createdAt} calendar={calendar} />
        <p className="whitespace-pre-wrap">{note.review.note}</p>
        <ReviewDates note={note} calendar={calendar} checkRecord={checkRecord} />
      </article>
    ))}
    {commitments.map(({ revision, before }) => <Commitment key={revision.id} revision={revision} before={before} calendar={calendar} />)}
  </div>
}

const dateChanges: Partial<Record<ReviewDateChange, string>> = {
  equivalent: 'The same instant as before, written differently.',
  earlier: 'The review moved earlier.',
  later: 'The review moved later.',
  'to-instant': 'An exact time replaced the whole workspace day.',
  'to-day': 'A whole workspace day replaced the exact time.',
}

function ReviewDates({ note, calendar, checkRecord }: {
  note: ReturnType<typeof reviewHistory>['notes'][number]
  calendar: ReviewCalendar | undefined
  checkRecord: boolean
}) {
  const { revision, revisionComparison, date, before, change, problem, unchangedSince } = note
  // A different spelling of an instant does not establish how the schedule was recorded.
  if (!problem && revisionComparison === 'unchanged' && change === 'unchanged') return <p>
    The revision kept <ReviewDate value={date} calendar={calendar} />. {unchangedSince && checkRecord ? 'The current record needs confirmation.' : 'This note and revision completed that review without scheduling another.'}
  </p>

  return <>
    {problem ? <p className="font-semibold">{problem} Confirm the review with the owner.</p> : null}
    {(!problem || change === 'equivalent') && dateChanges[change] ? <p>{dateChanges[change]}</p> : null}
    {before && change !== 'unchanged' ? <p>Before · <ReviewDate value={before} calendar={calendar} /></p> : null}
    <p>On the note · <ReviewDate value={date} calendar={calendar} /></p>
    {revision && revisionComparison !== 'unchanged' ? <p>
      On revision {revision.revisionNumber} · <ReviewDate value={revision.reviewAt} calendar={calendar} />{revisionComparison === 'equivalent' ? ' · Same instant as the note' : null}
    </p> : null}
    {!problem && datesAgree(change) ? <p>Check the schedule with the owner before treating this review as closed.</p> : null}
  </>
}

function Commitment({ revision, before, calendar }: { revision: DecisionRevision; before?: string; calendar: ReviewCalendar | undefined }) {
  const { named, marked, agrees } = savedSelection(revision)
  const change = dateChanges[compareReviewDates(before ?? null, revision.reviewAt)]
  return <div className="border-t border-penny-line pt-3">
    <h3 className="font-bold">Revision {revision.revisionNumber}</h3>
    <ReviewRecordedAt value={revision.createdAt} calendar={calendar} />
    <p className="mt-1">Selected bet · {named?.title ?? revision.selectedCandidateBetId}</p>
    {!agrees ? <p className="mt-1 font-semibold">Check this selection. The snapshot marks {marked.map(bet => bet.title).join(', ') || 'no bet'} as selected. Confirm the choice with the owner.</p> : null}
    <p className="mt-1">Review date at commitment · <ReviewDate value={revision.reviewAt} calendar={calendar} /></p>
    {before && change ? <p className="mt-1">{change} Before this revision · <ReviewDate value={before} calendar={calendar} /></p> : null}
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
