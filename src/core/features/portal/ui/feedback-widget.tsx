import { type CSSProperties, useCallback, useEffect, useRef, useState } from 'react'
import branding from '@/branding.json'
import { BrandRoot } from '@/core/ui/app/BrandRoot'
import { CoinMark } from '@/core/ui/brand/CoinMark'
import type { PublicBoard, PublicRequestCard, PublicRequestDetail } from '@/core/shared/api/public'
import { widgetReleasesPath, type WidgetReleaseEntry } from '@/core/shared/api/widget-releases'
import { FeedbackDetail } from '../../requests/ui/public-feedback-pages'
import { PublicRequestCardView } from '../../requests/ui/public-request-card'
import { buttonClass, fieldClass, fieldLabelClass, secondaryButtonClass } from './portal-classes'
import { PublicEmpty, ResourceFailure, ResourceLoading } from './public-primitives'
import { usePublicResource } from './public-resource'
import { SubmitFeedbackForm } from './submit-feedback'
import { WidgetChangelog } from './widget-changelog'
import { readWidget, useWidgetHost } from './widget-host'

type View = {kind:'browse'|'submit'|'changelog'} | {kind:'detail';slug:string}

export function FeedbackWidget() {
  const host = useWidgetHost()
  const [appearance] = usePublicResource<{companyName:string;accent:string;showLogo:boolean}>('/api/public/branding')
  const brand = appearance.kind === 'ready'
    ? appearance.data : {companyName:branding.name,accent:branding.accent,showLogo:branding.logo === 'penny-mark'}
  const [boards] = usePublicResource<PublicBoard[]>('/api/public/boards')
  const [changelogOpening,setChangelogOpening] = useState(0)
  const [releases,reloadReleases] = usePublicResource<WidgetReleaseEntry[]>(widgetReleasesPath, {
    scope: host.kind + ':' + changelogOpening, enabled: host.kind !== 'connecting', request: readWidget,
  })
  const unread = releases.kind === 'ready' ? releases.data.filter(release => release.unread).length : 0
  const [view,setView] = useState<View>({kind:'browse'})
  const [query,setQuery] = useState('')
  const main = useRef<HTMLElement>(null)
  const go = useCallback((next:View) => {
    setView(next)
    main.current?.focus()
    window.scrollTo(0,0)
  }, [])
  const browse = useCallback(() => go({kind:'browse'}), [go])
  const open = useCallback((slug:string) => go({kind:'detail',slug}), [go])
  const canSubmit = host.kind === 'ready' && boards.kind === 'ready' && boards.data.some(board => board.postingPolicy === 'requesters')

  return <BrandRoot className="public-portal min-h-svh" style={{'--penny-brand-accent':brand.accent} as CSSProperties}>
    <header className="flex flex-wrap items-center gap-3 border-b border-penny-line px-4 py-3 sm:px-6">
      {brand.showLogo?<CoinMark className="shrink-0 [--coin-slot:2rem]" />:null}
      <h1 className="min-w-0 break-words text-xl font-bold text-penny-ink">{brand.companyName} feedback</h1>
    </header>
    <main ref={main} tabIndex={-1} aria-label="Product feedback and updates" className="min-w-0 space-y-4 px-4 py-4 sm:px-6">
      {host.kind==='connecting'?<p role="status" className="text-sm text-penny-muted">Connecting to your product account…</p>:null}
      {host.kind==='unavailable'?<p role="status" className="text-sm text-penny-ink">Reopen feedback from the host product to sign in.</p>:null}
      {host.kind==='ready'?<p data-rer-private className="break-words text-sm text-penny-muted">Signed in as {host.name}</p>:null}
      <nav aria-label="Widget sections" className="flex flex-wrap gap-2">
        <button type="button" className={view.kind==='browse'?buttonClass:secondaryButtonClass}
          aria-current={view.kind==='browse'?'page':undefined} onClick={browse}>All feedback</button>
        <button type="button" className={view.kind==='changelog'?buttonClass:secondaryButtonClass}
          aria-current={view.kind==='changelog'?'page':undefined} aria-label={unread>0?`What’s new, ${unread} unread`:undefined} onClick={()=>{
            if(view.kind!=='changelog') setChangelogOpening(opening=>opening+1)
            go({kind:'changelog'})
          }}>
          What’s new{unread>0?<span className="rounded-full bg-penny-card px-2 text-penny-ink" aria-hidden="true">{unread}</span>:null}
        </button>
      </nav>
      {view.kind==='changelog'?<WidgetChangelog key={host.kind} releases={releases} reload={reloadReleases} identified={host.kind==='ready'} />:null}
      {view.kind==='browse'?<>
        {canSubmit?<button type="button" className={buttonClass} onClick={()=>go({kind:'submit'})}>Submit feedback</button>:null}
        <WidgetSearch query={query} onSearch={setQuery} onOpen={open} />
      </>:null}
      {view.kind==='detail'?<WidgetDetail key={view.slug} slug={view.slug} />:null}
      {view.kind==='submit'&&host.kind==='ready'?<SubmitFeedbackForm widget={{context:host.context,onBrowse:browse,onOpen:open}} />:null}
    </main>
  </BrandRoot>
}

function WidgetSearch({query,onSearch,onOpen}:{query:string;onSearch:(value:string)=>void;onOpen:(slug:string)=>void}) {
  const [requests,retry] = usePublicResource<PublicRequestCard[]>(`/api/public/requests${query?'?'+new URLSearchParams({q:query}):''}`)
  useEffect(()=>{
    const poll=window.setInterval(retry,4000)
    return ()=>window.clearInterval(poll)
  },[retry])
  return <section className="space-y-4" aria-label="Published feedback">
    <form className="flex flex-wrap items-end gap-3" onSubmit={event=>{
      event.preventDefault()
      const data = new FormData(event.currentTarget)
      onSearch(String(data.get('q')??'').trim())
    }}>
      <label className={`${fieldLabelClass} flex-1`}>Search feedback<input type="search" name="q" defaultValue={query} maxLength={200} className={fieldClass} /></label>
      <button className={secondaryButtonClass}>Search</button>
    </form>
    {requests.kind==='loading'?<ResourceLoading label="Loading published feedback…" />:null}
    {requests.kind==='error'?<ResourceFailure status={requests.status} onRetry={retry} />:null}
    {requests.kind==='ready'&&requests.data.length===0?<PublicEmpty title="No published feedback found">Try another search or open a new request.</PublicEmpty>:null}
    {requests.kind==='ready'?requests.data.map(request=><PublicRequestCardView key={request.slug} request={request} onOpen={onOpen} />):null}
  </section>
}

function WidgetDetail({slug}:{slug:string}) {
  const [resource,retry] = usePublicResource<PublicRequestDetail>(`/api/public/requests/${encodeURIComponent(slug)}`)
  const unavailable=resource.kind==='error'&&(resource.status===404||resource.status===410)
  useEffect(()=>{
    if(unavailable)return
    const poll=window.setInterval(retry,4000)
    return ()=>window.clearInterval(poll)
  },[retry,unavailable])
  if (resource.kind==='loading') return <ResourceLoading label="Loading feedback…" />
  if (resource.kind==='error') return <ResourceFailure status={resource.status} onRetry={retry} />
  return <FeedbackDetail request={resource.data} onChange={retry} hostOnly />
}
