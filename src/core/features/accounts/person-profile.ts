export interface ProfileRequest {
  id: string
  slug: string
  title: string
}

export interface PersonProfile {
  id: string
  displayName: string
  posts: ProfileRequest[]
}

export function requesterProfileHref(id: string) {
  return `/app/requesters/${encodeURIComponent(id)}`
}

export function requesterProfileResource(id: string) {
  return `/api/operator/requesters/${encodeURIComponent(id)}`
}
