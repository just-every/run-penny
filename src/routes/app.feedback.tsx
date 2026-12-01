import { validateQueueSearch } from '@/core/features/workspace/saved-view-search'
import { ListQueryRefusal } from '@/core/app/ui/list-query-refusal'
import { loadOperatorResources } from '@/core/app/loaders'
import { createFileRoute } from '@tanstack/react-router'
import { EvidenceInboxPage } from '@/core/features/evidence'


export const Route = createFileRoute('/app/feedback')({
  validateSearch: validateQueueSearch,
  errorComponent: ListQueryRefusal,
  loaderDeps: ({ search }) => search,
  loader: ({ location }) => loadOperatorResources({ data: location.href }),
  component: EvidenceInboxPage,
})
