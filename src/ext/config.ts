import branding from '../branding.json'

/**
 * Public configuration for the installation. Set the name, description and
 * feedback heading in src/branding.json. The portal and the separate run-site
 * footer both use showPoweredByCredit.
 */
export const publicLandingConfig = {
  ownerName: branding.name,
  portalDescription: branding.description,
  feedbackHeading: branding.feedbackHeading,
  showPoweredByCredit: true,
} as const
