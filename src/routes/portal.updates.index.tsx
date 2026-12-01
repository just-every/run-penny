import {useEditorLeafReady} from '@/core/features/editor/client'
import {useLocation} from '@tanstack/react-router'
import { loadPublicResources } from '@/core/app/loaders'
import { createFileRoute } from '@tanstack/react-router'
import { publicLandingConfig } from '@/core/app/extension-config'
import { PublicUpdatesPage } from '@/core/features/releases/ui/public-release-pages'
import { changelogFeeds } from '@/core/features/releases/feed-links'

export const Route = createFileRoute('/portal/updates/')({
  loaderDeps: ({ search }) => search,
  loader: ({ location }) => loadPublicResources({ data: location.href }),
  head: () => ({
    links: changelogFeeds.map(feed => ({
      rel: 'alternate', href: feed.href, type: feed.type, title: `${publicLandingConfig.ownerName} product updates (${feed.name})`,
    })),
  }),
  component: function PublicLeaf() { useEditorLeafReady(useLocation({select:location=>location.pathname})); return <PublicUpdatesPage content={publicLandingConfig} /> },
})
