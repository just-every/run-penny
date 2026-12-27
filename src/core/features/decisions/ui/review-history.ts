import type { DecisionHistory, DecisionReview, DecisionRevision } from '../history'
import { compareReviewDates, datesAgree, reviewDateKind, type ReviewDateChange } from './review-calendar'

export function savedSelection(revision: DecisionRevision) {
  const named = revision.bets.find(bet => bet.candidateBetId === revision.selectedCandidateBetId)
  const marked = revision.bets.filter(bet => bet.disposition === 'selected')
  return { named, marked, agrees: marked.length === 1 && marked[0] === named }
}

type RecordWithDate = DecisionReview | DecisionRevision

// A dated review can change the schedule between two commitments. A revision
// and its linked note describe one event. Keep gaps in the sequence so a later
// review never appears to have retained a date across a disputed record.
export function reviewHistory({ revisions, reviews }: DecisionHistory) {
  const byId = new Map(revisions.map(revision => [revision.id, revision]))
  const records: RecordWithDate[] = [...revisions]
  const disputed = new Map<RecordWithDate, string>()
  const linkedRevisions = new Set<DecisionRevision>()
  const linked = reviews.map(review => {
    const revision = review.decisionRevisionId ? byId.get(review.decisionRevisionId) : undefined
    const revisionComparison = revision && compareReviewDates(revision.reviewAt, review.reviewAt)
    if (!revision) {
      records.push(review)
      if (review.decisionRevisionId) disputed.set(review, 'The linked revision is missing.')
    } else {
      if (revisionComparison === 'unknown') {
        disputed.set(revision, 'The review date on the note or revision is missing or unclear.')
      } else if (!datesAgree(revisionComparison)) {
        disputed.set(revision, 'The review dates on this revision and its notes do not agree.')
      } else if (linkedRevisions.has(revision) && !disputed.has(revision)) {
        disputed.set(revision, 'More than one note links to this revision.')
      }
      linkedRevisions.add(revision)
    }
    return { review, revision, revisionComparison }
  })

  const events = records.map(record => ({ record, at: Date.parse(record.createdAt) })).sort((a, b) => a.at - b.at)
  const ordered = (!revisions.length || revisions.at(-1)?.revisionNumber === 1)
    && events.every(({ record }) => reviewDateKind(record.createdAt) === 'instant')
    && revisions.every((revision, index) => {
      const newer = revisions[index - 1]
      return !newer || (newer.revisionNumber === revision.revisionNumber + 1 && Date.parse(newer.createdAt) >= Date.parse(revision.createdAt))
    })
  function unambiguous(index: number) {
    const event = events[index]
    if (!ordered || !event || event.at === events[index - 1]?.at || event.at === events[index + 1]?.at) return
    return event.record
  }

  const previous = new Map<RecordWithDate, string>()
  events.forEach(({ record }, index) => {
    const prior = unambiguous(index - 1)
    if (!prior || disputed.has(prior) || !unambiguous(index)) return
    if (prior.reviewAt && reviewDateKind(prior.reviewAt) !== 'invalid') previous.set(record, prior.reviewAt)
  })

  // A later edit can leave a completed date in place. Changing away and
  // back to that date, or a gap in the record, ends the comparison.
  const last = unambiguous(events.length - 1)
  const latest = last && !disputed.has(last) ? last : undefined
  const unchanged = new Set<RecordWithDate>()
  for (let i = events.length - 1; i >= 0; i--) {
    const record = unambiguous(i)
    if (!record || disputed.has(record) || !latest || !datesAgree(compareReviewDates(record.reviewAt, latest.reviewAt))) break
    unchanged.add(record)
  }
  const notes = linked.map(({ review, revision, revisionComparison }) => {
    const record = revision ?? review
    const before = previous.get(record) ?? null
    const change = compareReviewDates(before, review.reviewAt)
    return {
      review, revision, revisionComparison, date: review.reviewAt, before, change,
      unchangedSince: unchanged.has(record), problem: reviewProblem(review, revision, change, disputed.get(record)),
    }
  })
  // Revisions without a note can still move the date. Include intervening
  // dated reviews, and never count a linked note as a second change.
  const commitments = revisions.map(revision => ({
    revision, before: linkedRevisions.has(revision) ? undefined : previous.get(revision),
  }))
  const tied = events.some(({ at }, index) => at === events[index - 1]?.at)
  return { latest, notes, commitments, ordered: ordered && !tied }
}

function reviewProblem(review: DecisionReview, revision: DecisionRevision | undefined, change: ReviewDateChange, dispute?: string) {
  const date = review.reviewAt
  if (!review.note?.trim()) return 'No review note is visible.'
  if (dispute) return dispute
  if (!revision && !date) return 'This note has no replacement date or linked revision.'
  if (!date || reviewDateKind(date) === 'invalid') return 'The review date cannot be confirmed.'
  if (revision && !datesAgree(compareReviewDates(review.createdAt, revision.createdAt))) return 'The note and revision have different or unclear recording times.'
  if (revision && !savedSelection(revision).agrees) return 'The selected bet on this revision cannot be confirmed.'
  if (change === 'unknown') return 'The previous date is unclear. Check whether this review set a new date.'
  if (!revision && datesAgree(change)) return 'This note has no new date and no linked revision.'
}
