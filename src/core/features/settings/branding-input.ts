import { z } from 'zod'
import { businessInput } from './mail-identity'
import { portalThemes } from './portal-brand'

function readableAccent(hex: string) {
  const values = [1, 3, 5].map(index => parseInt(hex.slice(index, index + 2), 16) / 255)
    .map(value => value <= .04045 ? value / 12.92 : ((value + .055) / 1.055) ** 2.4)
  return 1.05 / (.2126 * values[0] + .7152 * values[1] + .0722 * values[2] + .05) >= 4.5
}

const httpsWebsite = z.string().trim().max(2048).pipe(z.url({ protocol: /^https$/ })).refine(value => {
  const url = new URL(value)
  return !url.username && !url.password && /^https:\/\//i.test(value)
}).transform(value => new URL(value).href)

export const brandingInput = z.object({
  description: z.string().trim().min(1).max(300),
  accent: z.string().regex(/^#[a-fA-F0-9]{6}$/).refine(readableAccent, 'Choose an accent with enough contrast.'),
  showLogo: z.boolean(),
  companyName: businessInput.shape.companyName.optional(),
  websiteUrl: httpsWebsite.nullable().optional(),
  theme: z.enum(portalThemes).optional(),
}).strict()
