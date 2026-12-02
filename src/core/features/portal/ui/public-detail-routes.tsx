import { useParams } from '@tanstack/react-router'
import { PublicFeedbackDetailPage } from '@/core/features/requests/ui/public-feedback-pages'
import { PublicReleaseDetailPage } from '@/core/features/releases/ui/public-release-pages'

export function PublicFeedbackDetailRoute() {
  const { requestSlug } = useParams({ from: '/portal/feedback/$requestSlug' })
  return <PublicFeedbackDetailPage requestSlug={requestSlug} />
}

export function PublicReleaseDetailRoute() {
  const { releaseSlug } = useParams({ from: '/portal/updates/$releaseSlug' })
  return <PublicReleaseDetailPage releaseSlug={releaseSlug} />
}
