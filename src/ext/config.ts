import branding from '../branding.json'

const { name, description, submissionGuidance = '' }: {
  name: string
  description: string
  submissionGuidance?: string
} = branding

/**
 * BUYER-OWNED CONFIGURATION
 *
 * Set the shared name, accent, description and optional submission guidance
 * in src/branding.json. Use showPoweredByCredit for the footer credit.
 */
export const publicLandingConfig = {
  ownerName: name,
  portalDescription: description,
  submissionGuidance: submissionGuidance.trim(),
  showPoweredByCredit: true,
} as const
