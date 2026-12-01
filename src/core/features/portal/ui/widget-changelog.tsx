import { useEffect, useRef, useState } from 'react'
import { releaseReactions, widgetReleasesPath, type ReleaseReaction, type WidgetReleaseEntry, type WidgetReleaseNotes } from '@/core/shared/api/widget-releases'
import { ReleaseMarkdown } from '../../releases/ui/release-markdown'
import { formatPublicDate } from './public-format'
import { secondaryButtonClass, textLinkClass } from './portal-classes'
import { PublicCard, PublicEmpty, ReleaseType, ResourceFailure, ResourceLoading } from './public-primitives'
import { usePublicResource, type PublicResourceState } from './public-resource'

import { readWidget, widgetRequest } from './widget-host'

const reactionOptions = Object.entries(releaseReactions) as [ReleaseReaction, string][]

export function WidgetChangelog({ releases, reload, identified }: {
  releases: PublicResourceState<WidgetReleaseEntry[]>
  reload: () => void
  identified: boolean
}) {
  const [slug, setSlug] = useState<string | null>(null)
  const [seenAttempt, setSeenAttempt] = useState(0)
  const [seenFailed, setSeenFailed] = useState(false)
  const section = useRef<HTMLElement>(null)
  const open = (next: string | null) => {
    setSlug(next)
    section.current?.focus()
    window.scrollTo(0, 0)
  }

  useEffect(() => {
    if (!identified || releases.kind !== 'ready') return
    const slugs = releases.data.filter(release => release.unread).map(release => release.slug)
    if (!slugs.length) return
    const controller = new AbortController()
    const { signal } = controller
    async function markSeen() {
      for (let start = 0; start < slugs.length; start += 100) {
        const response = await widgetRequest(widgetReleasesPath + '/seen', {
          method: 'POST', body: { slugs: slugs.slice(start, start + 100) }, signal,
        })
        if (!response.ok) throw new Error('Updates could not be marked as read.')
      }
      if (!signal.aborted) reload()
    }
    void markSeen().catch(() => { if (!signal.aborted) setSeenFailed(true) })
    return () => controller.abort()
  }, [releases, reload, identified, seenAttempt])

  return <section ref={section} tabIndex={-1} aria-label="What’s new" className="min-w-0 space-y-4">
    {slug ? <>
      <button type="button" className={secondaryButtonClass} onClick={() => open(null)}>All updates</button>
      <WidgetReleaseDetail key={slug} slug={slug} identified={identified} />
    </> : <>
      <h2 className="text-xl font-bold text-penny-ink">What’s new</h2>
      {releases.kind === 'loading' ? <ResourceLoading label="Loading published updates…" /> : null}
      {releases.kind === 'error' ? <ResourceFailure status={releases.status} onRetry={reload} /> : null}
      {seenFailed ? <p role="status" className="flex flex-wrap items-center gap-2 text-sm">Updates could not be marked as read.
        <button type="button" className={secondaryButtonClass} onClick={() => { setSeenFailed(false); setSeenAttempt(value => value + 1) }}>Try again</button>
      </p> : null}
      {releases.kind === 'ready' && releases.data.length === 0
        ? <PublicEmpty title="There are no updates yet.">Published updates will appear here.</PublicEmpty> : null}
      {releases.kind === 'ready' ? releases.data.map(release => <PublicCard key={release.slug} className="space-y-2 p-4">
        <ReleaseDate release={release} />
        <h3 className="break-words text-lg font-bold [overflow-wrap:anywhere]">
          <button type="button" className={`${textLinkClass} text-left`} onClick={() => open(release.slug)}>{release.title}</button>
        </h3>
      </PublicCard>) : null}
    </>}
  </section>
}

function ReleaseDate({ release }: { release: Pick<WidgetReleaseEntry, 'releaseType' | 'publicationDate'> }) {
  return <div className="flex flex-wrap items-center gap-2">
    <ReleaseType type={release.releaseType} />
    <time className="text-sm text-penny-muted" dateTime={release.publicationDate}>{formatPublicDate(release.publicationDate)}</time>
  </div>
}

function WidgetReleaseDetail({ slug, identified }: { slug: string; identified: boolean }) {
  const path = widgetReleasesPath + '/' + encodeURIComponent(slug)
  const [resource, reload] = usePublicResource<WidgetReleaseNotes>(path, { request: readWidget })
  if (resource.kind === 'loading') return <ResourceLoading label="Loading release notes…" />
  if (resource.kind === 'error') return <ResourceFailure status={resource.status} onRetry={reload} />
  const release = resource.data
  const image = (src: string, alt: string) => <WidgetReleaseImage path={path + '/attachments/' + src.split('/').at(-1)} alt={alt} />
  return <PublicCard className="space-y-4 p-4">
    <ReleaseDate release={release} />
    <h2 className="break-words text-xl font-bold [overflow-wrap:anywhere]">{release.title}</h2>
    <ReleaseMarkdown body={release.body} slug={release.slug} embedded renderImage={image} />
    <div className="flex flex-wrap gap-3 text-sm">
      {release.publicUrl ? <a href={release.publicUrl} target="_blank" rel="noreferrer" className={textLinkClass}>Open release on the changelog</a> : null}
      {release.setupUrl ? <a href={release.setupUrl} target="_blank" rel="noreferrer" className={textLinkClass}>Setup or usage link</a> : null}
    </div>
    {identified ? <WidgetReactions path={path} initial={release.reaction} /> : null}
  </PublicCard>
}

function WidgetReleaseImage({ path, alt }: { path: string; alt: string }) {
  const [url, setUrl] = useState('')
  const [failed, setFailed] = useState(false)
  useEffect(() => {
    const controller = new AbortController()
    let objectUrl = ''
    void widgetRequest(path, { signal: controller.signal }).then(async response => {
      if (!response.ok) throw new Error('Image unavailable')
      const blob = await response.blob()
      if (controller.signal.aborted) return
      objectUrl = URL.createObjectURL(blob)
      setUrl(objectUrl)
    }).catch(() => { if (!controller.signal.aborted) setFailed(true) })
    return () => {
      controller.abort()
      if (objectUrl) URL.revokeObjectURL(objectUrl)
    }
  }, [path])
  if (failed) return <span>{alt || 'Image unavailable'}</span>
  return url ? <img src={url} alt={alt} className="h-auto max-w-full rounded-xl" /> : null
}

function WidgetReactions({ path, initial }: { path: string; initial: ReleaseReaction | null }) {
  const [reaction, setReaction] = useState(initial)
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  async function react(next: ReleaseReaction) {
    setBusy(true)
    setMessage('')
    try {
      const response = await widgetRequest(path + '/reaction', {
        method: 'PUT', body: { reaction: reaction === next ? null : next },
      })
      if (!response.ok) throw new Error('Your reaction could not be saved.')
      const result = await response.json() as { reaction: ReleaseReaction | null }
      setReaction(result.reaction)
      setMessage(result.reaction ? 'Reaction saved.' : 'Reaction removed.')
    } catch {
      setMessage('Your reaction could not be saved. Try again.')
    } finally {
      setBusy(false)
    }
  }
  return <fieldset className="min-w-0 border-t border-penny-line pt-3">
    <legend className="text-sm font-semibold">React to this update</legend>
    <div className="flex flex-wrap gap-2">
      {reactionOptions.map(([value, label]) => <button key={value} type="button" disabled={busy}
        aria-pressed={reaction === value} className={`${secondaryButtonClass} aria-pressed:bg-penny-ink/10 aria-pressed:ring-2 aria-pressed:ring-penny-ink`}
        onClick={() => void react(value)}>{label}</button>)}
    </div>
    {message ? <p role="status" className="mt-2 text-sm">{message}</p> : null}
  </fieldset>
}
