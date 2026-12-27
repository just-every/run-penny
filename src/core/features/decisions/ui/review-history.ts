import type { DecisionHistory, DecisionReview, DecisionRevision } from '../history'
import { reviewDateKind } from './review-calendar'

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
  const disputed = new Set<RecordWithDate>()
  const linked = reviews.map(review => {
    const revision = review.decisionRevisionId ? byId.get(review.decisionRevisionId) : undefined
    if (!revision) records.push(review)
    if (review.decisionRevisionId && !revision) disputed.add(review)
    if (revision && review.reviewAt && review.reviewAt !== revision.reviewAt) disputed.add(revision)
    return { review, revision }
  })

  const events = records.map(record => ({ record, at: Date.parse(record.createdAt) })).sort((a, b) => a.at - b.at)
  const ordered = events.every(({ record }) => reviewDateKind(record.createdAt) === 'instant')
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
    if (!record || disputed.has(record) || !record.reviewAt || record.reviewAt !== latest?.reviewAt) break
    unchanged.add(record)
  }
  const notes = linked.map(({ review, revision }) => {
    const record = revision ?? review
    const before = previous.get(record) ?? null
    const date = review.reviewAt ?? revision?.reviewAt ?? null
    return { review, revision, date, before, unchangedSince: unchanged.has(record), problem: reviewProblem(review, revision, date, before) }
  })
  return { latest, notes, ordered }
}

function reviewProblem(review: DecisionReview, revision: DecisionRevision | undefined, date: string | null, before: string | null) {
  if (!review.note?.trim()) return 'No review note is visible.'
  if (review.decisionRevisionId && !revision) return 'The linked revision is missing.'
  if (revision && review.reviewAt && review.reviewAt !== revision.reviewAt) return 'The note and its revision give different dates.'
  if (revision && !savedSelection(revision).agrees) return 'The selected bet on this revision cannot be confirmed.'
  if (!revision && !date) return 'This note has no replacement date or linked revision.'
  if (!date || reviewDateKind(date) === 'invalid') return 'The review date cannot be confirmed.'
  if (!before) return 'The previous date is unclear. Check whether this review set a new date.'
  if (!revision && date === before) return 'The date is unchanged and no revision is linked.'
}
