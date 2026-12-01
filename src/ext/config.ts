import branding from '../branding.json'

const { name, description, submissionGuidance = '', feedbackHeading = 'What should we improve?' }: {
  name: string
  description: string
  feedbackHeading?: string
  submissionGuidance?: string
} = branding

/**
 * Public configuration for the installation. Set the name, description and
 * feedback heading, accent and submission guidance in src/branding.json. The portal and the separate run-site
 * footer both use showPoweredByCredit.
 */
export const publicLandingConfig = {
  ownerName: name,
  portalDescription: description,
  submissionGuidance: submissionGuidance.trim(),
  feedbackHeading,
  showPoweredByCredit: true,
} as const
