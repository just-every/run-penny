import { z } from 'zod'
import { choiceLabel, recordId } from '../submission-forms/questions'

export const newPoll = z.object({
 prompt: z.string().trim().min(1).max(160),
 choices: z.array(choiceLabel).min(2).max(5).refine(choices => new Set(choices).size === choices.length),
}).strict()
export const pollAnswer = z.object({ pollId: recordId, choice: z.number().int().min(0).max(4) }).strict()
export type PollInput = z.infer<typeof newPoll>
export type PollAnswer = z.infer<typeof pollAnswer>
export type PollTarget = 'requests' | 'releases'
export type PublicPoll = PollInput & { id: string }
export type PollResult = PublicPoll & { closedAt: string | null; totals: number[] }
