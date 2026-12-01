import { useEffect, useState } from 'react'
import { acceptHostIdentity, hostRequesterHeaders, hostRequesterName } from '../../auth/host-client'
import type { WidgetContext } from '../../requests/native-submission'

type WidgetHost = { kind:'connecting'|'unavailable' } | { kind:'ready'; name:string; context:WidgetContext }

export function useWidgetHost():WidgetHost {
  const [host,setHost] = useState<WidgetHost>({kind:'connecting'})
  useEffect(() => {
    if (window.parent === window) {
      setHost({kind:'unavailable'})
      return
    }

    const controller = new AbortController()
    const { signal } = controller
    let origins: string[] = []
    let parentOrigin: string | undefined
    const unavailable = () => { if (!signal.aborted) setHost({kind:'unavailable'}) }
    const timer = window.setTimeout(unavailable, 20000)
    const receive = async (event:MessageEvent) => {
      if (parentOrigin || event.source !== window.parent || !origins.includes(event.origin) ||
          event.data?.type !== 'penny-widget-identity' || event.data?.version !== 1) return

      parentOrigin = event.origin
      try {
        const context = event.data.context as WidgetContext | undefined
        if (!context || typeof context.pageUrl !== 'string' || new URL(context.pageUrl).origin !== parentOrigin) throw new Error()
        await acceptHostIdentity(event.data.identity, signal)
        setHost({kind:'ready', name:hostRequesterName(), context})
      } catch {
        unavailable()
      } finally {
        window.clearTimeout(timer)
      }
    }
    const onKeyDown = (event:KeyboardEvent) => {
      if (event.key === 'Escape' && parentOrigin) window.parent.postMessage({type:'penny-widget-close',version:1},parentOrigin)
    }
    const onIdentityChange = () => { if (!hostRequesterName()) unavailable() }

    window.addEventListener('message', receive)
    window.addEventListener('keydown', onKeyDown)
    window.addEventListener('penny-requester-changed',onIdentityChange)
    void fetch('/api/public/identity/host/frames',{credentials:'omit',cache:'no-store',signal}).then(async response => {
      if (!response.ok) throw new Error()
      const result = await response.json() as {origins:string[]}
      origins = result.origins
      for (const origin of origins) window.parent.postMessage({type:'penny-widget-ready',version:1},origin)
    }).catch(unavailable)

    return () => {
      controller.abort()
      window.clearTimeout(timer)
      window.removeEventListener('message', receive)
      window.removeEventListener('keydown', onKeyDown)
      window.removeEventListener('penny-requester-changed',onIdentityChange)
    }
  }, [])
  return host
}

export function widgetRequest(path: string, { body, method, signal }: {
  body?: object
  method?: 'POST' | 'PUT'
  signal?: AbortSignal
} = {}) {
  return fetch(path, {
    method, signal, credentials: 'omit', cache: 'no-store',
    headers: { ...hostRequesterHeaders(), ...(body ? { 'Content-Type': 'application/json' } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  })
}

export const readWidget = (path: string, signal: AbortSignal) => widgetRequest(path, { signal })
