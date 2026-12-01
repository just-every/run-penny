import { z } from 'zod'

export const feedbackSources = {
 portal_request: 'Requester submission',
 sales_call: 'Sales call',
 support_conversation: 'Support conversation',
 interview: 'Interview',
 email: 'Email',
 free_text: 'Free text',
 survey: 'Survey',
 discord: 'Discord',
 browser_extension: 'Browser capture',
} as const

export const maxFeedbackRules = 30
export const feedbackPreviewLimit = 50
const target = z.string().min(1).max(160)
const rule = z.object({
 sourceType: z.enum(Object.keys(feedbackSources) as (keyof typeof feedbackSources)[]).nullable(),
 boardId: target.nullable(),
 keyword: z.string().trim().min(1).max(160).nullable(),
 action: z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('owner'), targetId: target }).strict(),
  z.object({ kind: z.literal('tag'), targetId: target }).strict(),
 ]),
}).strict().refine(value => value.sourceType || value.boardId || value.keyword)

export const feedbackRulesInput = z.object({ rules: z.array(rule).max(maxFeedbackRules) }).strict()
export const saveFeedbackRulesInput = feedbackRulesInput.extend({ previewReceipt: z.string().regex(/^[\w-]{43}$/).optional() })
export type FeedbackRule = z.infer<typeof rule>

export type FeedbackRuleSettings = {
 canConfigure: false
} | {
 canConfigure: true
 rules: FeedbackRule[]
 boards: { id: string; name: string }[]
 operators: { id: string; displayName: string }[]
 tags: { id: string; name: string }[]
}

export interface FeedbackRulePreview {
 scanned: number
 totalMatches: number
 matches: { evidenceId: string; sourceType: string; boardName: string | null; excerpt: string; position: number }[]
 previewReceipt: string
}
