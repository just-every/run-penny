import { createRootRoute } from '@tanstack/react-router'
import { loadRootData } from '@/core/app/loaders'
import { PennyNotFound } from '@/core/app/root-layout'
import { PennyRootLayout } from '@/core/app/root-layout'
import { RootFailure } from '@/core/app/ui/page-failure'
import { coinFaviconLinks } from '@/core/ui/brand/coin'
import { fontLinks } from '@/core/ui/brand/font-head'
import branding from '@/branding.json'

export const Route = createRootRoute({
  // Docs and installation pages share a root match but use different branding.
  preload: false,
  shouldReload: true,
  loader: {
    staleReloadMode: 'blocking',
    handler: async ({ location }) => {
      const { pathname } = location
      const docs = pathname === '/docs' || pathname.startsWith('/docs/')
      const data = await loadRootData({ data: !docs })
      return { ...data, companyName: data.companyName ?? branding.name }
    },
  },
  component: PennyRootLayout,
  head: ({ loaderData }) => ({ links: [...fontLinks, ...coinFaviconLinks], meta: [{ charSet: 'utf-8' }, { name: 'viewport', content: 'width=device-width, initial-scale=1' }, { title: loaderData?.companyName ?? branding.name }] }),
  notFoundComponent: PennyNotFound,
  errorComponent: RootFailure,
})
