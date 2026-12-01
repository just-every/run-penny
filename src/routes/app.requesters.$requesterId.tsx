import { createFileRoute, notFound } from '@tanstack/react-router'
import { loadOperatorResources } from '@/core/app/loaders'
import { requesterProfileResource } from '@/core/features/accounts/person-profile'
import { PersonProfilePage } from '@/core/features/accounts/ui/person-profile-page'

export const Route = createFileRoute('/app/requesters/$requesterId')({
  loader: async ({ location, params }) => {
    const resources = await loadOperatorResources({ data: location.href })
    if (resources[requesterProfileResource(params.requesterId)]?.status === 404) throw notFound()
    return resources
  },
  component: PersonProfileRoute,
})

function PersonProfileRoute() {
  const { requesterId } = Route.useParams()
  return <PersonProfilePage id={requesterId} />
}
