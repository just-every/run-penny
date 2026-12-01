import { useState } from 'react'
import { fieldClass, fieldLabelClass } from '../../portal/ui/portal-classes'
import { answerTextLimit, isVisible, ratingChoices, visibleAnswers, type Answer, type Answers, type Question } from '../questions'

function readAnswer(data: FormData, question: Question): Answer | undefined {
 if (question.type === 'multiple') {
  const values = data.getAll(question.id).map(String)
  return values.length ? values : undefined
 }
 const value = String(data.get(question.id) ?? '').trim()
 if (!value) return undefined
 return question.type === 'number' || question.type === 'rating' ? Number(value) : value
}

export function readAnswerFields(data: FormData, questions: readonly Question[]): Answers {
 const answers: Answers = {}
 for (const question of questions) {
  const value = readAnswer(data, question)
  if (value !== undefined) answers[question.id] = value
 }
 return visibleAnswers(questions, answers)
}

export function SubmissionQuestions({ questions }: { questions: readonly Question[] }) {
 const [answers, setAnswers] = useState<Answers>({})
 if (!questions.length) return null
 return <fieldset className="min-w-0 space-y-4" onChange={event => {
  const form = event.currentTarget.form
  if (form) setAnswers(readAnswerFields(new FormData(form), questions))
 }}>
  <legend className="mb-1 font-bold text-penny-ink">Board questions</legend>
  <p className="text-sm text-penny-muted">Your answers are visible to the feedback team.</p>
  {questions.filter(question => isVisible(question, answers)).map(question =>
   <QuestionField key={question.id} question={question} answered={answers[question.id] !== undefined} />)}
 </fieldset>
}

function QuestionField({ question, answered }: { question: Question; answered: boolean }) {
 const { id, label, required, type } = question
 const caption = <>{label}{required ? ' (required)' : ' (optional)'}</>
 if (type === 'multiple') {
  return <fieldset className="min-w-0">
   <legend className="break-words text-sm font-semibold text-penny-ink">{caption}</legend>
   {question.choices.map((choice, index) => <label key={choice} className="flex min-h-11 items-center gap-2 break-words text-sm text-penny-ink">
    <input name={id} value={choice} type="checkbox" className="size-4 shrink-0 accent-penny-ink"
     required={required && index === 0 && !answered} onInvalid={event => {
      event.currentTarget.setCustomValidity('Choose at least one option.')
     }} onChange={event => {
      const first = event.currentTarget.form?.elements.namedItem(id)
      if (first instanceof RadioNodeList && first[0] instanceof HTMLInputElement) first[0].setCustomValidity('')
     }}/>
    <span className="min-w-0">{choice}</span>
   </label>)}
  </fieldset>
 }
 return <label className={`${fieldLabelClass} break-words`}>{caption}
  {type === 'text' ? <textarea name={id} required={required} className={fieldClass} rows={2} maxLength={answerTextLimit} />
   : type === 'number' ? <input name={id} required={required} className={fieldClass} type="number" step="any" />
   : <select name={id} required={required} className={fieldClass} defaultValue="">
    <option value="">Select an answer</option>
    {(type === 'rating' ? ratingChoices : question.choices).map(choice => <option key={choice} value={choice}>{choice}</option>)}
   </select>}
 </label>
}
