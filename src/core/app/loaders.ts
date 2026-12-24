import { createServerFn } from '@tanstack/react-start'
import { z } from 'zod'

const documentInput = z.string().max(2048).refine((path) => path.startsWith('/') && !path.startsWith('//'))

export const loadRootData = createServerFn({ method: 'GET' }).validator(z.boolean()).handler(async ({ data: installationBrand }) => (await import('./private-read.server')).privateRead('page_frame', async () => {
  const [{ getRequest }, { requestContext }, { createPennyRuntime }, { companyName }, { editorConfiguration }, { editorOwner }] = await Promise.all([
    import('@tanstack/react-start/server'),
    import('./request-context.server'),
    import('./runtime'),
    import('@/core/features/settings/company-name'),
    import('@/core/features/editor/config'),
    import('@/core/features/editor/owner'),
  ])
  const { bindings, configuration } = requestContext()
  const runtime = createPennyRuntime(bindings, configuration)
  const editorAdmission = bindings.RER_MANAGEMENT_ORIGIN && bindings.RER_INSTALLATION_ID
    ? editorOwner(runtime, getRequest()).then(owner => Boolean(owner && editorConfiguration(runtime)))
    : false
  const [name, editorAuthorized] = await Promise.all([installationBrand ? companyName(runtime) : null, editorAdmission])
  return { companyName: name, editorAuthorized }
}))

export const loadPublicResources = createServerFn({ method: 'GET' })
  .validator(documentInput)
  .handler(async ({ data }) => {
    const [{ publicResources }, { privateRead }] = await Promise.all([import('./resources.server'), import('./private-read.server')])
    return privateRead('public_page', () => publicResources(data))
  })

export const loadOperatorResources = createServerFn({ method: 'GET' })
  .validator(documentInput)
  .handler(async ({ data }) => {
    const [{ operatorResources }, { privateRead }] = await Promise.all([import('./resources.server'), import('./private-read.server')])
    return privateRead('operator_page', () => operatorResources(data))
  })
