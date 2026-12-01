import { createFileRoute } from '@tanstack/react-router'
import { loadPublicResources } from '@/core/app/loaders'
import { portalBrandHead } from '@/core/features/portal/ui/portal-brand-head'
import { PublicPortalOutlet } from '@/core/features/home/ui/public-landing'

export const Route = createFileRoute('/portal')({
  loader: () => loadPublicResources({ data: '/portal' }),
  head: ({ loaderData }) => portalBrandHead(loaderData),
  component: PublicPortalOutlet,
})
