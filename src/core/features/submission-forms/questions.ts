import { z } from 'zod'

export const questionTypes = ['text', 'single', 'multiple', 'number', 'rating'] as const
export const ratingChoices = [1, 2, 3, 4, 5]
export const questionLimit = 10
export const answerTextLimit = 1000
export const choiceLabel = z.string().trim().min(1).max(80)
export const recordId = z.string().regex(/^[0-9A-HJKMNP-TV-Z]{26}$/)
const choiceList = z.array(choiceLabel).min(2).max(8).refine(choices => new Set(choices).size === choices.length)
const questionShape = z.object({
 id: recordId,
 label: z.string().trim().min(1).max(160),
 type: z.enum(questionTypes),
 required: z.boolean(),
 choices: z.array(choiceLabel).max(8),
 when: z.object({ questionId: recordId, equals: z.union([choiceLabel, z.number().int()]) }).strict().nullable(),
}).strict()

export type Question = z.infer<typeof questionShape>
export type FormDefinition = { revision: string | null; questions: Question[] }
export type Answer = string | number | string[]
export type Answers = Record<string, Answer>
export type SubmissionQuestionInput = { formRevision?: string; answers?: Answers }
export type CapturedAnswer = { question: Question; value: Answer }
export const emptyForm: FormDefinition = { revision: null, questions: [] }

export const questionList = z.array(questionShape).max(questionLimit).superRefine((questions, context) => {
 const prior = new Map<string, Question>()
 for (const [index, question] of questions.entries()) {
  const hasChoices = question.type === 'single' || question.type === 'multiple'
  const source = question.when && prior.get(question.when.questionId)
  const choices = source ? conditionChoices(source) : []
  if (prior.has(question.id) ||
      (hasChoices ? !choiceList.safeParse(question.choices).success : question.choices.length > 0) ||
      (question.when && !choices.includes(question.when.equals))) {
   context.addIssue({ code: 'custom', path: [index], message: 'Check the choices and the earlier question used by the condition.' })
  }
  prior.set(question.id, question)
 }
})

export const submissionQuestionShape = {
 formRevision: recordId.optional(),
 answers: z.record(recordId, z.union([
  z.string().trim().min(1).max(answerTextLimit), z.number(), z.array(choiceLabel).min(1).max(8),
 ])).refine(answers => Object.keys(answers).length <= questionLimit).optional(),
}

export function conditionChoices(question: Question): (string | number)[] {
 if (question.type === 'single' || question.type === 'multiple') return question.choices
 return question.type === 'rating' ? ratingChoices : []
}

export function isVisible(question: Question, visibleAnswers: Answers): boolean {
 if (!question.when) return true
 const value = visibleAnswers[question.when.questionId], expected = question.when.equals
 return Array.isArray(value) ? typeof expected === 'string' && value.includes(expected) : value === expected
}

export function visibleAnswers(questions: readonly Question[], answers: Answers): Answers {
 const active: Answers = {}
 for (const question of questions) {
  const value = answers[question.id]
  if (value !== undefined && isVisible(question, active)) active[question.id] = value
 }
 return active
}

export function validAnswer(question: Question, value: Answer): boolean {
 switch (question.type) {
  case 'text': return typeof value === 'string' && value.trim().length > 0 && value.length <= answerTextLimit
  case 'number': return typeof value === 'number' && Number.isFinite(value)
  case 'rating': return typeof value === 'number' && ratingChoices.includes(value)
  case 'single': return typeof value === 'string' && question.choices.includes(value)
  case 'multiple': return Array.isArray(value) && value.length > 0 && new Set(value).size === value.length && value.every(option => question.choices.includes(option))
 }
}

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
