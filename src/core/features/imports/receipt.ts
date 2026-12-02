import type { ImportPlan, SourceRecord } from '../../../../base/modules/import-kit/src/types'
import type { NativeImportValue } from './types'
import {sourceCells,addCells,type AggregateCell,type AggregateTotal} from './receipt-aggregates'
import { asObject } from './mapping-support'
import { uservoiceAccumulator,type UserVoiceReceipt } from './uservoice-receipt'
import {redactedArtifacts} from './redaction-policy'
import {duplicateKind,duplicateReason,originalOccurrence} from './stream-duplicates'

export interface FeedbackReceipt {
 phase:string
 sources:{kind:string;read:number;generated:number;eligible:number;applied:number;reused:number;skipped:{reason:string;count:number}[]}[]
 destinations:{table:string;planned:number;created:number;removed:number;retained:number}[]
 skippedRows:{kind:string;sourceId:string;artifact:string;reason:string}[]
 omissions:{kind:string;field:string;count:number;reason:string}[]
 aggregates:AggregateTotal[]
 unresolved:{kind:string;sourceId:string;field:string;target:string}[]
 identities:{kind:string;treatment:string}[]
 effects:{mail:number;notifications:number}
 originalsRetained:boolean
 conflicts:{kind:string;sourceId:string;reason:string}[]
 uservoice?:UserVoiceReceipt
 voteImportance?:{sourceValue:string;importance:number|null;planned:number;created:number;removed:number;retained:number}[]
}
export function feedbackReceipt(plans:Iterable<ImportPlan>,phase='preview',committed=new Map<string,{owned:boolean;reversed:boolean}>(),legacySummary=false):FeedbackReceipt {
 const accumulator=receiptAccumulator(phase,committed,legacySummary);for(const plan of plans)accumulator.add(plan);return accumulator.finish()
}
export function receiptAccumulator(phase='preview',committed=new Map<string,{owned:boolean;reversed:boolean}>(),legacySummary=false){
 const sources=new Map<string,FeedbackReceipt['sources'][number]>(),destinations=new Map<string,FeedbackReceipt['destinations'][number]>(),omissions=new Map<string,FeedbackReceipt['omissions'][number]>(),aggregates=new Map<string,FeedbackReceipt['aggregates'][number]>(),unresolved:FeedbackReceipt['unresolved']=[]
 const skippedRows:FeedbackReceipt['skippedRows']=[]
 const history=uservoiceAccumulator(),parents=new Map<string,string>(),votes:{request:string;requester:string;owned:boolean;reversed:boolean}[]=[]
 const importanceCounts=new Map<string,NonNullable<FeedbackReceipt['voteImportance']>[number]>()
 let originalsRetained=true
 const sourceKind=(kind:string)=>{const source=sources.get(kind)??{kind,read:0,generated:0,eligible:0,applied:0,reused:0,skipped:[]};sources.set(kind,source);return source}
 const skipped=(record:SourceRecord,reason:string)=>{
  const source=sourceKind(record.kind),prior=source.skipped.find(item=>item.reason===reason)
  if(prior)prior.count++;else source.skipped.push({reason,count:1})
  skippedRows.push({kind:record.kind,sourceId:record.sourceId,artifact:record.location.artifact,reason})
 }
 // Keep only accounting data across page boundaries. A repeated occurrence
 // carries a reference to the first decision, never another native effect.
 type RowAccounting={cells:AggregateCell[];decimal:boolean;omitted:FeedbackReceipt['omissions']}
 const accounting=new Map<string,RowAccounting>()
 function countCells(row:RowAccounting){
  for(const item of row.omitted)item.count++
  addCells(aggregates,row.cells,row.decimal)
 }
 const add=(plan:ImportPlan)=>{
  const withheld=redactedArtifacts(plan.source.artifacts)
  originalsRetained&&=!withheld
  // Read the recorded mapping decision; the source payload still supplies
  // the field names even when policy withheld the original file.
  const unmappedCanny=(kind:string)=>['entries','companies','statusChanges'].includes(kind)
  const skipReason=(record:SourceRecord,reason:string)=>!legacySummary&&withheld&&unmappedCanny(record.kind)
   ?'No native mapping for '+record.kind+'. Privacy settings withheld the original file.':reason
  for(const issue of plan.diagnostics.filter(d=>d.code==='UNRESOLVED_REFERENCE'))unresolved.push({kind:issue.kind!,sourceId:issue.sourceId!,field:issue.field!,target:issue.message})
  const key=(record:SourceRecord)=>JSON.stringify([record.kind,record.sourceId]),entries=new Map(plan.entries.map(entry=>[key(entry.source),entry])),seen=new Set<string>()
  // Base keeps every original source record while deduplicating applied entries.
  // Read counts, aggregate cells and retained-only omissions belong to each row.
  for(const record of plan.source.records){
   if(record.kind===duplicateKind){
    const original=originalOccurrence(record),source=sourceKind(original.kind)
    const generated=original.location.pointer?.startsWith('penny:generated:')
    source.read+=Number(!generated);source.generated+=Number(Boolean(generated))
    const row=accounting.get(key(original))
    if(row&&!legacySummary)countCells(row)
    skipped(original,duplicateReason)
    continue
   }
   const kind=record.kind,source=sourceKind(kind),identity=key(record),entry=entries.get(identity)
   const generated=record.location.pointer?.startsWith('penny:generated:')||kind==='users'&&record.sourceId.startsWith('csv-author:')&&record.location.artifact.endsWith('.csv')||record.location.artifact==='owner-board-mapping.json'
   source.read+=Number(!generated);source.generated+=Number(generated)
   if(seen.has(identity))skipped(record,duplicateReason)
   seen.add(identity)
   const omitted:FeedbackReceipt['omissions']=[]
   const notes=entry?.unmapped??[]
   const fields=!legacySummary&&unmappedCanny(kind)&&notes.length&&!entry?.effects.length
    ?Object.keys(asObject(record.payload)).filter(field=>field!=='id').map(field=>({field,reason:notes[0].reason})):notes
   for(const item of fields){
    const field=item.field??'(source row)',reason=skipReason(record,item.reason),key=JSON.stringify([kind,field,reason])
    const prior=omissions.get(key)??{kind,field,reason,count:0}
    omissions.set(key,prior);omitted.push(prior)
   }
   const cells=sourceCells(record),decimal=!legacySummary&&asObject(record.payload)._format!=='uservoice-ideas-csv'
   const row={cells,decimal,omitted}
   if(cells.length||omitted.length)accounting.set(identity,row)
   countCells(row);history.add(record)
  }
  for(const entry of plan.entries){
   if(entry.source.kind===duplicateKind)continue
   const source=sourceKind(entry.source.kind);source.eligible+=Number(entry.effects.length>0&&!entry.rejection)
   const state=committed.get(entry.identity)
   if(state&&entry.effects.length){if(state.owned)source.applied++;else source.reused++}
   if(entry.rejection||!entry.effects.length)skipped(entry.source,skipReason(entry.source,entry.rejection??entry.unmapped[0]?.reason??'No mapped effects'))
   for(const effect of entry.effects)for(const row of (effect.value as unknown as NativeImportValue).rows){
    if(row.table==='requests'&&row.values.merged_into_request_id)parents.set(String(row.values.id),String(row.values.merged_into_request_id))
    if(row.table==='request_vote_contributions')votes.push({request:String(row.values.request_id),requester:String(row.values.requester_id),owned:Boolean(state?.owned),reversed:Boolean(state?.reversed)})
    if(row.table==='penny_vote_importance'){
     const sourceValue=String(asObject(entry.source.payload).votePriority),item=importanceCounts.get(sourceValue)??{sourceValue,importance:row.values.importance as number|null,planned:0,created:0,removed:0,retained:0}
     item.planned++;if(state?.owned){item.created++;if(state.reversed)item.removed++;else item.retained++}importanceCounts.set(sourceValue,item)
    }
    const item=destinations.get(row.table)??{table:row.table,planned:0,created:0,removed:0,retained:0};item.planned++
    if(state?.owned){item.created++;if(state.reversed)item.removed++;else item.retained++}destinations.set(row.table,item)
   }
  }
 }
 const finish=():FeedbackReceipt=>{
 const uservoice=history.finish()
 const plannedVotes=new Set<string>(),createdVotes=new Set<string>(),retainedVotes=new Set<string>()
 for(const vote of votes){let request=vote.request;const visited=new Set<string>();while(parents.has(request)&&!visited.has(request)){visited.add(request);request=parents.get(request)!}const key=request+':'+vote.requester;plannedVotes.add(key);if(vote.owned){createdVotes.add(key);if(!vote.reversed)retainedVotes.add(key)}}
 if(votes.length)destinations.set('request_votes',{table:'request_votes',planned:plannedVotes.size,created:createdVotes.size,removed:createdVotes.size-retainedVotes.size,retained:retainedVotes.size})
 return {phase,skippedRows,sources:[...sources.values()],destinations:[...destinations.values()],omissions:[...omissions.values()],aggregates:[...aggregates.values()],unresolved,identities:[...sources.keys()].map(kind=>({kind,treatment:kind==='users'?'Historical, non-authorizing contributors only: no login, verified identity, consent or outreach audience.':'Historical evidence only: no login, verified identity, consent, outreach audience or commercial authority.'})),effects:{mail:0,notifications:0},originalsRetained,conflicts:[],...(uservoice?{uservoice}:{}),...(importanceCounts.size?{voteImportance:[...importanceCounts.values()]}:{})}
 };return {add,finish}
}
/** Keep the sealed bundle summary stable for archived and replayed jobs.
 * Row-level skip details are derived from the retained plans when read. */
export function receiptSummary({skippedRows,...summary}:FeedbackReceipt){
 void skippedRows
 return summary
}
