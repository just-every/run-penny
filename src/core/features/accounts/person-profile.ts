export interface ProfileRequest {
  id: string
  slug: string
  title: string
}

export interface ProfileAddress {
  id: string
  email: string
  verifiedAt: string | null
  suppressedAt: string | null
}

export interface ProfilePermission {
  id: string
  email: string
  request: ProfileRequest | null
  source: 'submission' | 'vote' | 'follow' | 'subscription'
  origin: 'explicit' | 'vote_subscription' | 'author_subscription'
  grantedAt: string
  revokedAt: string | null
  suppressedAt: string | null
}

export interface ProfileEvidence {
  id: string
  wording: string
  sourceType: string
  sourceLabel: string | null
  sourceUrl: string | null
  observedAt: string
}

export interface PersonProfile {
  id: string
  displayName: string
  blockedAt: string | null
  emailMutedAt: string | null
  accounts: { slug: string; name: string }[]
  addresses: ProfileAddress[]
  posts: (ProfileRequest & { moderationState: string })[]
  votes: (ProfileRequest & { importanceLabel: string | null; proxy: boolean })[]
  follows: (ProfileRequest & { mutedAt: string | null })[]
  comments: { id: string; request: ProfileRequest; body: string; moderationState: string }[]
  evidence: ProfileEvidence[]
  proxyEvidence: { originId: string; request: ProfileRequest; source: string; sourceUrl: string | null }[]
  permissions: ProfilePermission[]
  weeklyChoice: { email: string; subscribed: boolean; revokedAt: string | null; currentEpoch: boolean } | null
}

export function isRequesterProfileId(id: string): boolean {
  return id.length > 0 && id.length <= 160 && !/[\p{Cc}/\\]/u.test(id)
}

export function requesterProfileHref(id: string) {
  return `/app/requesters/${encodeURIComponent(id)}`
}

export function requesterProfileResource(id: string) {
  return `/api/operator/requesters/${encodeURIComponent(id)}`
}
