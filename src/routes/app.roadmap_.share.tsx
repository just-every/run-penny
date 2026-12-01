import { createFileRoute } from '@tanstack/react-router'
import { loadOperatorResources } from '@/core/app/loaders'
import { ListQueryRefusal } from '@/core/app/ui/list-query-refusal'
import { SharedRoadmapPage } from '@/core/features/roadmap/ui/shared-roadmap-page'
import { validateRoadmapSearch } from '@/core/features/roadmap/view-query'

export const Route = createFileRoute('/app/roadmap_/share')({
  validateSearch: validateRoadmapSearch,
  errorComponent: ListQueryRefusal,
  loaderDeps: ({ search }) => search,
  loader: ({ location }) => loadOperatorResources({ data: location.href }),
  headers: () => ({ 'Cache-Control': 'private, no-store', 'Referrer-Policy': 'no-referrer' }),
  component: SharedRoadmapPage,
})
