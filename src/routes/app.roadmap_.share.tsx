import { createFileRoute } from '@tanstack/react-router'
import { loadOperatorResources } from '@/core/app/loaders'
import { ListQueryRefusal } from '@/core/app/ui/list-query-refusal'
import { roadmapSharePath } from '@/core/features/roadmap/share-view'
import { SharedRoadmapPage } from '@/core/features/roadmap/ui/shared-roadmap-page'
import { validateListSearch } from '@/core/features/workspace/list-query'

export const Route = createFileRoute('/app/roadmap_/share')({
  validateSearch: validateListSearch,
  errorComponent: ListQueryRefusal,
  loaderDeps: ({ search }) => search,
  loader: ({ location }) => loadOperatorResources({ data: roadmapSharePath + location.searchStr }),
  headers: () => ({ 'Cache-Control': 'private, no-store', 'Referrer-Policy': 'no-referrer' }),
  component: SharedRoadmapPage,
})
