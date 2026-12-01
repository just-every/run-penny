import { z } from 'zod'

export const objectiveId = z.string().regex(/^[0-9A-HJKMNPQRSTVWXYZ]{26}$/)
export const objectiveKinds = ['feature', 'decision', 'roadmap'] as const
export const maxKeyResults = 20

export const keyResults = z.array(z.object({
 name: z.string().trim().min(1).max(160),
 target: z.string().trim().min(1).max(120),
}).strict()).max(maxKeyResults)

const fields = z.object({
 name: z.string().trim().min(1).max(160),
 ownerId: objectiveId,
 startsOn: z.iso.date(),
 endsOn: z.iso.date(),
 keyResults: keyResults.default([]),
}).strict()
const dateOrder = ({startsOn, endsOn}: {startsOn: string; endsOn: string}) => startsOn <= endsOn

export const objectiveInput = fields.refine(dateOrder)
export const objectiveEdit = fields.extend({ revision: z.number().int().positive() }).refine(dateOrder)
export const objectiveLink = z.object({
 kind: z.enum(objectiveKinds),
 targetId: objectiveId,
 linked: z.boolean(),
}).strict()

export type ObjectiveInput = z.infer<typeof objectiveInput>
export type ObjectiveLink = z.infer<typeof objectiveLink>
