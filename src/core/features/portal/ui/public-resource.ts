import { useMatches } from '@tanstack/react-router'
import type { Resources } from '@/core/app/resources.server'
import { useCallback, useEffect, useMemo, useState } from 'react'
import { resourceRequest } from '@/core/app/ui/resource-request'

export type PublicResourceState<T> =
  | { readonly kind: 'loading' }
  | { readonly kind: 'ready'; readonly data: T }
  | { readonly kind: 'error'; readonly status?: number }

const loading = { kind: 'loading' } as const

interface KeyedPublicResourceState<T> {
  readonly key: string
  readonly state: PublicResourceState<T>
}

class PublicResourceError extends Error {
  readonly status?: number

  constructor(status?: number) {
    super('The public resource could not be loaded.')
    this.status = status
  }
}

interface ResourceOptions {
  scope?: string
  enabled?: boolean
  request?: (path: string, signal: AbortSignal) => Promise<Response>
}

export function usePublicResource<T>(path: string, { scope = '', enabled = true, request }: ResourceOptions = {}): readonly [PublicResourceState<T>, () => void] {
  const matches = useMatches()
  const widget = matches.some(match => match.routeId === '/portal/widget')
  const prefetched = matches.map((match) => (match.loaderData as Resources | undefined)?.[path]).find((resource) => resource !== undefined)
  const [attempt, setAttempt] = useState(0)
  const resourceKey = `${path}\u0000${scope}\u0000`
  const key = resourceKey + attempt
  const [resource, setResource] = useState<KeyedPublicResourceState<T>>({ key, state: { kind: 'loading' } })

  const retry = useCallback(() => setAttempt((current) => current + 1), [])

  useEffect(() => {
    if (!enabled || (attempt === 0 && prefetched)) return
    const controller = new AbortController()
    const pending = request ? request(path, controller.signal) : resourceRequest(path, controller.signal, widget ? 'omit' : 'same-origin')
    void pending
      .then(async (response) => {
        if (!response.ok) throw new PublicResourceError(response.status)
        return await response.json() as T
      })
      .then((data) => {
        if (!controller.signal.aborted) setResource({ key, state: { kind: 'ready', data } })
      })
      .catch((error: unknown) => {
        if (controller.signal.aborted) return
        setResource({ key, state: { kind: 'error', status: error instanceof PublicResourceError ? error.status : undefined } })
      })

    return () => controller.abort()
  }, [key, path, attempt, prefetched, widget, enabled, request])

  // One state object per snapshot: consumers key effects on it.
  const snapshot = useMemo<PublicResourceState<T> | null>(() => !prefetched ? null : prefetched.status === 200 ? { kind: 'ready', data: prefetched.data as T } : { kind: 'error', status: prefetched.status }, [prefetched])
  if (!enabled) return [loading, retry]
  if (attempt === 0 && snapshot) return [snapshot, retry]
  // Keep the visible snapshot while an explicit refresh is in flight, so its
  // controls retain focus and action confirmations. A failed response is still shown.
  if(resource.key!==key && resource.key.startsWith(resourceKey) && resource.state.kind==='ready')return [resource.state,retry]
  if(resource.key!==key && snapshot?.kind==='ready')return [snapshot,retry]
  return [resource.key === key ? resource.state : loading, retry]
}
