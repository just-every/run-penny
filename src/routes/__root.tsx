import {loadEditorAdmission} from '@/core/features/editor/admission'
import { createRootRoute } from '@tanstack/react-router'
import { publicLandingConfig } from '@/core/app/extension-config'
import { PennyNotFound } from '@/core/app/root-layout'
import { PennyRootLayout } from '@/core/app/root-layout'
import { fontLinks } from '@/core/ui/brand/font-head'

export const Route = createRootRoute({
  loader: () => loadEditorAdmission(),
  component: PennyRootLayout,
  head: () => ({ links: [...fontLinks], meta: [{ charSet: 'utf-8' }, { name: 'viewport', content: 'width=device-width, initial-scale=1' }, { title: publicLandingConfig.ownerName }] }),
  notFoundComponent: PennyNotFound,
})
