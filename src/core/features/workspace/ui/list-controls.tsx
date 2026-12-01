import type { ReactNode } from 'react'
import { WorkspaceLink, useWorkspaceForm } from './workspace-link'
import { useLocation } from '@tanstack/react-router'
import { useOperatorResource, type OperatorResourceState } from '@/core/app/ui/operator-resource'
import { fieldClass } from '@/core/features/auth/client-mutations'
import { fieldLabelClass, primaryButtonClass, secondaryButtonClass } from '@/core/ui/app/classes'
import { queryString, type OperatorPage, type ListEntity } from '../list-query'
import { isSavedViewEntity, type SavedView } from '../saved-view-search'
import { SavedListViews } from './saved-list-views'

interface ListPage<T> extends OperatorPage<T> {
 savedView?: SavedView
}
export function useOperatorList<T>(base:string):readonly [OperatorResourceState<readonly T[]>,()=>void,ListPage<T>|null] {
 const location=useLocation(), path=`${base}${location.searchStr}`
 const [state,retry]=useOperatorResource<ListPage<T>>(path)
 return [state.kind==='ready'?{kind:'ready',data:state.data.items}:state,retry,state.kind==='ready'?state.data:null]
}
export function ListControls({page,entity,hideForm=false,prefix='',unavailableView=false,formSearch,clearHref,children,roadmapObjectives}:{roadmapObjectives?:readonly {id:string;name:string}[];prefix?:string;formSearch?:string;clearHref?:string;children?:ReactNode;hideForm?:boolean;page:Pick<ListPage<unknown>,'page'|'pageSize'|'total'|'savedView'>|null;unavailableView?:boolean;entity:ListEntity|'search'|'overview'|'updates'}) {
 const submitFilters=useWorkspaceForm()
 const location=useLocation(), params=new URLSearchParams(location.searchStr),request=entity==='requests'
 const savedView=page?.savedView
 const filters=savedView?new URLSearchParams(queryString(savedView.filters)):params
 const keyName=(key:string)=>prefix?`${prefix}${key[0].toUpperCase()}${key.slice(1)}`:key
 const formParams = formSearch === undefined ? filters : new URLSearchParams(formSearch)
 const value=(key:string)=>formParams.get(keyName(key))
 const clearQuery=new URLSearchParams(params);for(const key of ['q','tag','sort','page'])clearQuery.delete(keyName(key))
 const input=(key:string,label:string)=><label className={fieldLabelClass}>{label}<input name={keyName(key)} defaultValue={value(key)??''} maxLength={key==='q'?200:160} className={fieldClass}/></label>
 const options=(key:string,label:string,values:readonly string[])=><label className={fieldLabelClass}>{label}<select name={keyName(key)} defaultValue={value(key)??''} className={fieldClass}><option value="">All</option>{values.map(value=><option key={value} value={value}>{value.replaceAll('_',' ')}</option>)}</select></label>
 function pageHref(number:number){const query=new URLSearchParams(params);query.set(keyName('page'),String(number));return `${location.pathname}?${query}`}
 return <div className="my-6 rounded-xl border border-penny-line bg-penny-card p-4">{!hideForm?<form onSubmit={submitFilters} action={location.pathname} method="get" className="grid min-w-0 gap-4 sm:grid-cols-2 xl:grid-cols-4" key={formSearch ?? location.searchStr}>
 {!prefix?[...params].filter(([key])=>key.startsWith('updates')).map(([key,val])=><input key={key} type="hidden" name={key} value={val}/>):null}
 {prefix?[...params].filter(([key])=>!key.startsWith(prefix)).map(([key,val])=><input key={key} type="hidden" name={key} value={val}/>):null}
 {!prefix && params.get('directory')?<input type="hidden" name="directory" value={params.get('directory')??''}/>:null}
 {!prefix?['unreviewed','attention','active'].map(key=>value(key)?<input key={key} type="hidden" name={key} value="true"/>:null):null}
 {input('q',entity==='search'?'Search Penny':entity==='updates'?'Search status updates':'Search')}{input('tag',entity==='updates'?'Status update tag':'Tag')}
 {entity!=='search'?<label className={fieldLabelClass}>{entity==='updates'?'Sort status updates':'Sort'}<select name={keyName('sort')} defaultValue={value('sort')??(['accounts','requesters'].includes(entity)?'name':'recent')} className={fieldClass}><option value="recent">Recent activity</option><option value="age">Oldest first</option><option value="name">Name</option>{request?<option value="votes">Vote total</option>:null}{entity==='evidence'?<option value="observed">Observed time</option>:null}</select></label>:null}
 {request?<>{options('moderation','Moderation',['awaiting_review','approved','rejected'])}{input('board','Board')}{options('status','Status',['unpublished','open','under_review','planned','in_progress','shipped','declined','withdrawn'])}{input('decision','Decision')}{input('account','Account')}</>:null}
 {entity==='evidence'?<>{options('status','Review state',['unreviewed','reviewed'])}{input('account','Account')}</>:null}
 {entity==='decisions'?<>{options('status','State',['draft','ready','committed','review_due'])}{input('account','Account')}</>:null}{entity==='requesters'?input('account','Account'):null}
 {entity==='roadmap'?options('status','Stage',['exploring','planned','in_progress','shipped','dropped']):null}
 {entity==='roadmap' && (roadmapObjectives?.length || value('objective') || value('group')) ? <>
  <label className={fieldLabelClass}>Objective<select name="objective" aria-label="Objective" defaultValue={value('objective')??''} className={fieldClass}>
   <option value="">All objectives</option>
   {value('objective') && !roadmapObjectives?.some(option=>option.id===value('objective')) ? <option value={value('objective')!}>Unavailable objective</option> : null}
   {roadmapObjectives?.map(option=><option key={option.id} value={option.id}>{option.name}</option>)}
  </select></label>
  <label className={fieldLabelClass}>Group by<select name="group" aria-label="Group by" defaultValue={value('group')??''} className={fieldClass}>
   <option value="">Stage</option><option value="objective">Objective</option>
  </select></label>
 </> : null}
 {entity==='releases'?options('status','State',['draft','published']):null}
 {children}
 <div className="flex flex-wrap items-end gap-3 xl:col-span-4"><button className={`${primaryButtonClass} shrink-0`}>{entity==='search'?'Search':entity==='updates'?'Apply status filters':'Apply filters'}</button><WorkspaceLink className={`${secondaryButtonClass} shrink-0`} href={clearHref ?? (prefix?`${location.pathname}${clearQuery.size?`?${clearQuery}`:''}`:`${location.pathname}${params.get('directory')?'?directory=requesters':''}`)}>Clear</WorkspaceLink></div>
 </form>:null}
 {isSavedViewEntity(entity) && !hideForm && !prefix ? <SavedListViews entity={entity} pathname={location.pathname}
  filters={filters} canSave={page !== null} current={savedView} unavailable={unavailableView && params.has('view')}/> : null}
 {page?<nav aria-label="List pages" className="mt-4 flex flex-wrap items-center gap-4 border-t border-penny-line pt-4"><p role="status" className="text-sm text-penny-muted">{page.total} {page.total === 1 ? 'result' : 'results'} · Page {page.page} of {Math.max(1,Math.ceil(page.total/page.pageSize))}</p>{page.page>1?<WorkspaceLink className={secondaryButtonClass} href={pageHref(page.page-1)}>Previous page</WorkspaceLink>:null}{page.page*page.pageSize<page.total?<WorkspaceLink className={secondaryButtonClass} href={pageHref(page.page+1)}>Next page</WorkspaceLink>:null}</nav>:null}</div>
}
