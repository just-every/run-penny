import { z } from 'zod'

export const scorecardId = z.string().regex(/^[0-9A-HJKMNP-TV-Z]{26}$/)
export const scorecardPath = '/api/operator/prioritisation/scorecards'

const criterion = z.object({
 name: z.string().trim().min(1).max(100),
 scale: z.union([z.literal(5), z.literal(10)]),
 weight: z.number().min(0.01).max(100),
}).strict()
export const scorecardCriteria = z.array(criterion).min(1).max(12)
 .refine(items => new Set(items.map(item => item.name.toLowerCase())).size === items.length)
export const scorecardName = z.string().trim().min(1).max(120)
export const scorecardEntity = z.enum(['requests', 'features'])
const definition = z.object({
 name: scorecardName,
 criteria: scorecardCriteria,
}).strict()
export const newScorecard = definition.extend({ entity: scorecardEntity })
export const changeScorecard = definition.extend({ versionId: scorecardId })
export const scoreRatings = z.array(z.number().int().min(1).max(10)).min(1).max(12)
export const scoreInput = z.object({ versionId: scorecardId, ratings: scoreRatings }).strict()

export type Criteria = z.infer<typeof scorecardCriteria>
export type ScorecardDefinition = z.infer<typeof definition>
export type ScorecardEntity = z.infer<typeof scorecardEntity>

export function ratingsMatch(criteria: Criteria, ratings: number[]) {
 return ratings.length === criteria.length && criteria.every((item, index) => ratings[index] <= item.scale)
}

export function weightedScore(criteria: Criteria, ratings: number[]) {
 const totalWeight = criteria.reduce((sum, item) => sum + item.weight, 0)
 return 100 * criteria.reduce((sum, item, index) => sum + (ratings[index] / item.scale) * (item.weight / totalWeight), 0)
}
