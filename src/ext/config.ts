import branding from '../branding.json'

/**
 * BUYER-OWNED CONFIGURATION
 *
 * These defaults apply before the owner configures the installation. Setup saves
 * the company name and a linked Base display name takes precedence when set.
 * `showPoweredByCredit` controls the software credit in the portal and product
 * site footers.
 */
export const publicLandingConfig = {
  ownerName: branding.name,
  portalDescription: branding.description,
  showPoweredByCredit: true,
} as const
