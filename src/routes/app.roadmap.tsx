import { invalidRoadmapQuery, validateRoadmapSearch } from '@/core/features/roadmap/view-query'
import { ListQueryRefusal } from '@/core/app/ui/list-query-refusal'
import { loadOperatorResources } from '@/core/app/loaders'
import { createFileRoute } from '@tanstack/react-router'
import { RoadmapPage } from '@/core/features/roadmap'


export const Route = createFileRoute('/app/roadmap')({
  validateSearch: validateRoadmapSearch,
  errorComponent: props => <ListQueryRefusal {...props} invalid={invalidRoadmapQuery} />,
  loaderDeps: ({ search }) => search,
  loader: ({ location }) => loadOperatorResources({ data: location.href }),
  component: RoadmapPage,
})
