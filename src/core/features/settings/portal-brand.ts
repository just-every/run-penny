import branding from '@/branding.json'
import { publicLandingConfig } from '@/core/app/extension-config'

export const publicBrandingPath = '/api/public/branding'
export const brandingSettingsPath = '/api/operator/settings/branding'
export const portalThemes = ['light', 'dark', 'system'] as const

export interface PortalBrand {
  companyName: string
  description: string
  accent: string
  showLogo: boolean
  websiteUrl: string | null
  theme: typeof portalThemes[number]
  logoUrl: string | null
  faviconUrl: string | null
}

export const defaultPortalBrand: PortalBrand = {
  companyName: publicLandingConfig.ownerName,
  description: publicLandingConfig.portalDescription,
  accent: branding.accent,
  showLogo: branding.logo === 'penny-mark',
  websiteUrl: null,
  theme: 'light',
  logoUrl: null,
  faviconUrl: null,
}
