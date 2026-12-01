import { createServerFn } from '@tanstack/react-start'
import { setResponseHeader } from '@tanstack/react-start/server'
import { z } from 'zod'

const documentInput = z.string().max(2048).refine((path) => path.startsWith('/') && !path.startsWith('//'))

export const loadPublicResources = createServerFn({ method: 'GET' })
  .validator(documentInput)
  .handler(async ({ data }) => {
    const path = new URL(data, 'https://document.invalid').pathname.replace(/\/$/, '')
    if (path === '/portal/roadmap' || path.startsWith('/portal/roadmap/') || path.startsWith('/portal/roadmaps/')) setResponseHeader('Cache-Control', 'private, no-store')
    const { publicResources } = await import('./resources.server')
    return publicResources(data)
  })

export const loadOperatorResources = createServerFn({ method: 'GET' })
  .validator(documentInput)
  .handler(async ({ data }) => {
    const { operatorResources } = await import('./resources.server')
    return operatorResources(data)
  })
