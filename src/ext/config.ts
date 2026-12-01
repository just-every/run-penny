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
 * in src/branding.json. Use this file for portal-only overrides and the footer
 * credit.
 */
export const publicLandingConfig = {
  ownerName: name,
  portalDescription: description,
  submissionGuidance,
  showPoweredByCredit: true,
} as const
