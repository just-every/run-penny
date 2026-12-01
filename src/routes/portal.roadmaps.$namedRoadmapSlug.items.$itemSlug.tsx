import { createFileRoute } from '@tanstack/react-router'
import { loadPublicResources } from '@/core/app/loaders'
import { publicLandingConfig } from '@/core/app/extension-config'
import { PublicRoadmapDetail } from '@/core/features/roadmap/ui/public-roadmap-detail'

export const Route = createFileRoute('/portal/roadmaps/$namedRoadmapSlug/items/$itemSlug')({
 loader: ({ location }) => loadPublicResources({ data: location.href }),
 component: function NamedRoadmapItem() {
  const { namedRoadmapSlug, itemSlug } = Route.useParams()
  return <PublicRoadmapDetail content={publicLandingConfig} slug={itemSlug} roadmapSlug={namedRoadmapSlug} />
 },
})
