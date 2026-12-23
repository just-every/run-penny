import { z } from 'zod'
import { feedbackBoardPolicySchema } from './board-policy'
import { FeedbackSourceError } from './ideas'
import { internalStatusMappings } from './internal-statuses'
import { importRoadmapSchema } from './status-roadmap-policy'
import type { SavedFeedbackInput } from './types'

const file=z.object({name:z.string().min(1).max(100),kind:z.enum(['boards','companies','users','posts','votes','comments','tags','merges']),version:z.enum(['v1','v2','classic-csv','ideas-csv','uservoice-ideas-csv','uservoice-voters-csv','relationships-v1']),base64:z.string(),boardId:z.string().optional(),tagMapping:z.record(z.string(),z.array(z.string().min(1))).optional(),ideas:z.object({key:z.string().min(1),title:z.string().min(1),details:z.string().min(1),status:z.string().min(1),created:z.string().min(1),author:z.string().min(1).optional(),aggregates:z.record(z.string(),z.enum(['count','company','revenue'])).optional(),omissions:z.array(z.string().min(1)).optional()}).strict().optional(),uservoice:z.object({scope:z.enum(['complete','filtered']).optional(),filter:z.string().min(1).max(1000).optional(),headings:z.record(z.string(),z.string().min(1)).optional(),forums:z.record(z.string(),z.string().min(1)).optional(),omissions:z.array(z.string().min(1)).optional()}).strict().optional()}).strict()
/** The one shape of a saved source: what the preview accepts is what the offline check accepts. */
export const savedFeedbackSchema=z.object({publicEta:z.literal(true).optional(),roadmap:importRoadmapSchema.optional(),internalStatuses:internalStatusMappings.optional(),boardPolicies:z.record(z.string().min(1),feedbackBoardPolicySchema).optional(),namespace:z.string().min(1).max(80),files:z.array(file).min(1),statuses:z.record(z.string(),z.enum(['open','under_review','planned','in_progress','shipped','declined'])),boards:z.array(z.object({id:z.string(),name:z.string(),isPrivate:z.boolean(),created:z.string()}).strict()).optional()}).strict()

export function savedFeedbackInput(value: unknown): SavedFeedbackInput {
 const read = savedFeedbackSchema.safeParse(value)
 if (read.success) return read.data
 throw new FeedbackSourceError('The source manifest does not have the shape the preview reads:', read.error.issues.map(issue => `${issue.path.join('.') || 'source.json'}: ${issue.message}.`))
}
