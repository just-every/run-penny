import { createRootRoute } from '@tanstack/react-router'
import { loadRootData } from '@/core/app/loaders'
import { PennyNotFound } from '@/core/app/root-layout'
import { PennyRootLayout } from '@/core/app/root-layout'
import { coinFaviconLinks } from '@/core/ui/brand/coin'
import { fontLinks } from '@/core/ui/brand/font-head'

export const Route = createRootRoute({
  loader: () => loadRootData(),
  component: PennyRootLayout,
  head: ({ loaderData }) => ({ links: [...fontLinks, ...coinFaviconLinks], meta: [{ charSet: 'utf-8' }, { name: 'viewport', content: 'width=device-width, initial-scale=1' }, { title: loaderData?.companyName }] }),
  notFoundComponent: PennyNotFound,
})
