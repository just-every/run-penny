export const widgetReleasesPath = '/api/public/widget/releases'

export const releaseReactions = {
  helpful: 'Helpful',
  love: 'Love it',
  not_for_me: 'Not for me',
} as const

export type ReleaseReaction = keyof typeof releaseReactions

export interface WidgetReleaseEntry {
  slug: string
  title: string
  releaseType: 'new' | 'improved' | 'fixed'
  publicationDate: string
  unread: boolean
}

export interface WidgetReleaseNotes extends Omit<WidgetReleaseEntry, 'unread'> {
  body: string
  setupUrl: string | null
  publicUrl: string | null
  reaction: ReleaseReaction | null
}
