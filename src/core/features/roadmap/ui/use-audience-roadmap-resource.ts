import { useEffect } from 'react'
import { usePublicResource } from '@/core/features/portal/ui/public-resource'

export function useAudienceRoadmapResource<T>(path: string, scoped = true) {
  const [resource, retry] = usePublicResource<T>(path)
  useEffect(() => {
    if (!scoped) return
    window.addEventListener('penny-roadmap-session-changed', retry)
    return () => window.removeEventListener('penny-roadmap-session-changed', retry)
  }, [scoped, retry])
  return [resource, retry] as const
}
