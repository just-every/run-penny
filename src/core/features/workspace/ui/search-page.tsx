import { WorkspaceLink, useWorkspaceForm } from './workspace-link'
import { useCompanyName } from '@/core/app/ui/use-company-name'
import { useLocation } from '@tanstack/react-router'
import { ListControls, useOperatorList } from './list-controls'
import type { SearchResult } from '../search-repository'
import type { ListEntity } from '../list-query'
import { OperatorCard } from '@/core/app/ui/operator-primitives'
import { OperatorEmpty, OperatorResourceFailure, OperatorResourceLoading, OperatorSessionExpired } from '@/core/app/ui/operator-resource-state'
import { fieldClass } from '@/core/features/auth/client-mutations'
import { primaryButtonClass } from '@/core/ui/app/classes'
import { Icon, type IconName } from '@/core/ui/app/Icon'
const kinds:ListEntity[]=['requests','evidence','decisions','roadmap','releases','requesters','accounts','products','components','features']
const icons:Record<ListEntity,IconName>={requests:'feedback',evidence:'evidence',decisions:'decisions',roadmap:'roadmap',releases:'releases',requesters:'accounts',accounts:'accounts',products:'board',components:'board',features:'board'}
// Responsive translation of converted-search/A.html: a wide search bar, type chips,
// then bordered rows with type, wording and record destination. Shared Penny tokens replace extracted pixel coordinates.
export function SearchPage() {
 const companyName=useCompanyName()
 const submitSearch=useWorkspaceForm()
 const location=useLocation(),params=new URLSearchParams(location.searchStr),[state,retry,page]=useOperatorList<SearchResult>('/api/operator/search')
 function typeHref(entity?:ListEntity){const query=new URLSearchParams(params);query.delete('page');entity?query.set('entity',entity):query.delete('entity');return `/app/search?${query}`}
 return <section><p className="text-[13px] font-bold uppercase tracking-widest text-penny-accent">Search</p><h1 className="mt-2 text-4xl font-bold tracking-tight">Search</h1><p className="mt-2 text-penny-muted">Find customer feedback, evidence, decisions, and more across your workspace.</p>
 <form onSubmit={submitSearch} action="/app/search" method="get" key={location.searchStr} className="mt-6 flex min-w-0 flex-wrap items-end gap-3 rounded-xl border border-penny-line bg-penny-card p-3 shadow-sm"><label className="min-w-0 basis-full grow sm:basis-0"><span className="sr-only">Search {companyName}</span><input name="q" type="search" maxLength={200} defaultValue={params.get('q')??''} className={`${fieldClass} !mt-0`} placeholder="Search your workspace"/></label><label className="w-36 max-w-full"><span className="sr-only">Tag</span><input name="tag" defaultValue={params.get('tag')??''} maxLength={160} className={`${fieldClass} !mt-0`} placeholder="Tag"/></label>{params.get('entity')?<input type="hidden" name="entity" value={params.get('entity')??''}/>:null}<button className={primaryButtonClass}>Search</button></form>
 <nav aria-label="Search record types" className="mt-4 flex flex-wrap gap-2">{[undefined,...kinds].map(entity=><WorkspaceLink key={entity??'all'} href={typeHref(entity)} aria-current={(params.get('entity')??undefined)===entity?'page':undefined} className={`rounded-full border border-penny-line px-4 py-2 text-sm font-semibold capitalize ${(params.get('entity')??undefined)===entity?'bg-penny-accent text-white':'bg-penny-card text-penny-ink'}`}>{entity?entity[0].toUpperCase()+entity.slice(1):'All'}</WorkspaceLink>)}</nav>
 <div className="mt-6 border-t border-penny-line pt-5">{state.kind==='loading'?<OperatorResourceLoading label={`Searching ${companyName}…`}/>:null}{state.kind==='session_expired'?<OperatorSessionExpired/>:null}{state.kind==='error'||state.kind==='not_found'?<OperatorResourceFailure title="Search could not be completed." onRetry={retry}/>:null}{state.kind==='ready'&&state.data.length===0?<OperatorEmpty title={params.get('q')?'No records match this search.':'Search your private workspace.'}>Enter a name or wording from a request, evidence, decision, roadmap item, release, requester, account, product, component or feature.</OperatorEmpty>:null}{state.kind==='ready'?<div className="space-y-3">{state.data.map(row=><OperatorCard key={`${row.entity}-${row.id}`} className="grid min-w-0 gap-4 p-5 md:grid-cols-[9rem_minmax(0,1fr)_8rem]"><div className="flex items-center gap-3"><Icon name={icons[row.entity]} className="shrink-0 text-penny-copper"/><span className="text-[13px] font-bold uppercase tracking-wide text-penny-muted">{row.entity}</span></div><div className="min-w-0"><h2 className="break-words text-lg font-bold"><WorkspaceLink href={row.href}>{row.title}</WorkspaceLink></h2>{row.snippet?<p className="mt-1 break-words text-sm leading-6 text-penny-muted">{row.snippet}</p>:null}</div><WorkspaceLink href={row.href} className="self-center font-semibold text-penny-accent">Open record →</WorkspaceLink></OperatorCard>)}</div>:null}</div><ListControls entity="search" page={page} hideForm/></section>
}
