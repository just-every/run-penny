import {loadEditorAdmission} from '@/core/features/editor/admission'
import { createRootRoute } from '@tanstack/react-router'
import { loadCompanyName } from '@/core/app/loaders'
import { PennyNotFound } from '@/core/app/root-layout'
import { PennyRootLayout } from '@/core/app/root-layout'
import { coinFaviconLinks } from '@/core/ui/brand/coin'
import { fontLinks } from '@/core/ui/brand/font-head'

export const Route = createRootRoute({
  loader: async () => {
    const [companyName, editorAuthorized] = await Promise.all([loadCompanyName(), loadEditorAdmission()])
    return { companyName, editorAuthorized }
  },
  component: PennyRootLayout,
  head: ({ loaderData }) => ({ links: [...fontLinks, ...coinFaviconLinks], meta: [{ charSet: 'utf-8' }, { name: 'viewport', content: 'width=device-width, initial-scale=1' }, { title: loaderData?.companyName }] }),
  notFoundComponent: PennyNotFound,
})
