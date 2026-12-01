import {useEditorLeafReady} from '@/core/features/editor/client'
import {useLocation} from '@tanstack/react-router'
import { loadPublicResources } from '@/core/app/loaders'
import { createFileRoute } from '@tanstack/react-router'
import { publicLandingConfig } from '@/core/app/extension-config'
import { SubmitFeedbackPage } from '@/core/features/portal/ui/submit-feedback'

export const Route = createFileRoute('/portal/feedback/new')({
  validateSearch: (search): { returnTo?: string } => typeof search.returnTo === 'string' ? { returnTo: search.returnTo } : {},
  loader: ({ location }) => loadPublicResources({ data: location.href }),
  component: function PublicLeaf() {
    useEditorLeafReady(useLocation({ select: location => location.pathname }))
    const { returnTo } = Route.useSearch()
    return <SubmitFeedbackPage content={publicLandingConfig} returnTo={returnTo} />
  },
})
