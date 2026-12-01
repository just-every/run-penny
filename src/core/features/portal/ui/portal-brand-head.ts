import type { Resources } from '@/core/app/resources.server'
import { defaultPortalBrand, publicBrandingPath, type PortalBrand } from '../../settings/portal-brand'

function brandFromResources(resources: Resources | undefined): PortalBrand {
  const resource = resources?.[publicBrandingPath]
  return resource?.status === 200 ? resource.data as unknown as PortalBrand : defaultPortalBrand
}

export function portalBrandHead(resources: Resources | undefined) {
  const { companyName, faviconUrl } = brandFromResources(resources)
  return {
    meta: [{ title: companyName }],
    links: [{ rel: 'icon', href: faviconUrl ?? '/brand/portal-icon.png' }],
  }
}
