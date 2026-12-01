import { createFileRoute } from '@tanstack/react-router'
import { loadOperatorResources } from '@/core/app/loaders'
import { ResponseResolutionPage } from '@/core/features/reports/timing-page'

export const Route = createFileRoute('/app/reports')({
  loaderDeps: ({ search }) => search,
  loader: ({ location }) => loadOperatorResources({ data: location.href }),
  component: ResponseResolutionPage,
})
