import { createFileRoute } from '@tanstack/react-router'
import { loadPublicResources } from '@/core/app/loaders'
import { publicLandingConfig } from '@/core/app/extension-config'
import { NamedPublicRoadmapPage } from '@/core/features/roadmap/ui/public-roadmap-page'

export const Route = createFileRoute('/portal/roadmaps/$namedRoadmapSlug/')({
 loader: ({ location }) => loadPublicResources({ data: location.href }),
 component: function NamedRoadmap() {
  const { namedRoadmapSlug } = Route.useParams()
  return <NamedPublicRoadmapPage content={publicLandingConfig} slug={namedRoadmapSlug} />
 },
})
