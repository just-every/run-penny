import { NativeError } from '../auth/native-tokens'
import { redactCaptured } from '../redaction/settings'
import { requesterInSegment } from '../segments/repository'
import { emptyForm, isVisible, validAnswer, visibleAnswers, type Answers, type CapturedAnswer, type FormDefinition, type Question, type SubmissionQuestionInput } from './questions'

export function decodeForm(revision: string | null, questions: string | null): FormDefinition {
 return revision && questions ? { revision, questions: JSON.parse(questions) as Question[] } : emptyForm
}

export async function readForm(db: D1Database, boardId: string) {
 const row = await db.prepare('SELECT revision, questions_json FROM penny_board_submission_forms WHERE board_id=?')
  .bind(boardId).first<{ revision: string; questions_json: string }>()
 return decodeForm(row?.revision ?? null, row?.questions_json ?? null)
}

export async function captureAnswers(db: D1Database, boardId: string, input: SubmissionQuestionInput) {
 const form = await readForm(db, boardId), given = input.answers ?? {}
 // Earlier clients can still submit on boards which have no questions.
 if ((form.questions.length || input.formRevision) && form.revision !== input.formRevision) {
  throw new NativeError('submission_form_changed', 409)
 }
 const active = visibleAnswers(form.questions, given)
 if (Object.keys(active).length !== Object.keys(given).length) throw new NativeError('submission_answers_invalid', 400)
 const text: Record<string, string> = {}
 const answers: CapturedAnswer[] = []
 for (const question of form.questions) {
  if (!isVisible(question, active)) continue
  const value = active[question.id]
  if (value === undefined) {
   if (question.required) throw new NativeError('submission_answers_required', 400)
   continue
  }
  if (!validAnswer(question, value)) throw new NativeError('submission_answers_invalid', 400)
  if (question.type === 'text' && typeof value === 'string') text[question.id] = value
  answers.push({ question, value })
 }
 const redacted = Object.keys(text).length ? await redactCaptured(db, text, Object.keys(text)) : null
 for (const answer of answers) answer.value = redacted?.input[answer.question.id] ?? answer.value
 const values: Answers = Object.fromEntries(answers.map(({ question, value }) => [question.id, value]))
 return { revision: form.revision, redactionRevision: redacted?.revision, answers, values }
}

export async function readSubmissionAnswers(db: D1Database, slug: string, segment: string | null) {
 const result = await db.prepare(`SELECT e.id, e.observed_at AS observedAt, a.answers_json AS answersJson
  FROM requests r JOIN request_evidence_links l ON l.request_id=r.id
  JOIN evidence_items e ON e.id=l.evidence_id JOIN penny_submission_answers a ON a.evidence_id=e.id
  WHERE r.slug=? AND (? IS NULL OR ${requesterInSegment('e.requester_id', '?')}) ORDER BY e.observed_at DESC,e.id DESC`)
  .bind(slug, segment, segment).all<{ id: string; observedAt: string; answersJson: string }>()
 return result.results.map(({ answersJson, ...row }) => ({ ...row, answers: JSON.parse(answersJson) as CapturedAnswer[] }))
}
