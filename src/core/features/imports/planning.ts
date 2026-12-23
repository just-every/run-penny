import { planD1Import,planD1ImportStream,canonicalJson,sha256 } from '../../../../base/modules/import-kit/src/d1/index'
import type { D1ImportContext,ImportPlan } from '../../../../base/modules/import-kit/src/d1/index'
import type { ImportStreamPlan } from '../../../../base/modules/import-kit/src/d1/streams'
import {planFingerprint} from '../../../../base/modules/import-kit/src/plan/index'
import type { SourceRecord } from '../../../../base/modules/import-kit/src/types'
import { sourceIdentity } from '../../../../base/modules/import-kit/src/provenance/identity'
import { canonicalSize } from '../../../../base/modules/import-kit/src/provenance/canonical-stream'
import {importRoadmapRecord} from './status-roadmap'
import { joinedPeople, repeatedByJoin } from './joined-people'
import { feedbackMapping } from './mapping'
import { withoutLabelNamespace, withoutMergedContribution } from './mapping-support'
import { readSavedFeedback } from './source'
import { importBounds,type SavedFeedbackInput } from './types'
import { receiptAccumulator } from './receipt'
import { detailsAccumulator,distinctRecords } from './receipt-details'
import { FeedbackSourceError } from './ideas'
import { planIterable } from './bundle'
import { erasedPlanRecords } from './erasure-preview'
import { NativeError } from '../auth/native-tokens'
import {redactFeedbackSource,assertPrivateRoadmapSnapshot} from './redaction-source'
import type {ImportRedactionPolicy} from './redaction-policy'

/** Customers keep using the old service during a move. Saved files that hold new
 * records beside finished ones import the new ones only: work done here on the
 * finished ones, such as publishing them, is neither compared nor touched. A
 * complete replay and an unfinished import keep their whole plan and its job. */
async function finishedRecords(records:SourceRecord[],finished:(record:SourceRecord)=>boolean,context:D1ImportContext):Promise<Set<string>>{
 const running=await context.storage.database.prepare("SELECT 1 found FROM ik_jobs WHERE destination=? AND namespace=? AND state NOT IN ('completed','undone','rolled_back') LIMIT 1").bind(context.destination,context.namespace).first()
 if(running)return new Set()
 const here=records.filter(finished)
 return new Set(here.length===records.length?[]:here.map(record=>record.kind+'\0'+record.sourceId))
}

export async function prepareFeedback(input:SavedFeedbackInput,context:D1ImportContext,actor:string,policy:ImportRedactionPolicy){
 const source=redactFeedbackSource(await readSavedFeedback(input),policy)
 const roadmap=await importRoadmapRecord(source,context.storage.database as unknown as D1Database)
 if(roadmap){assertPrivateRoadmapSnapshot(String((roadmap.payload as {before:string}).before),policy);source.records.push(roadmap)}
 const nativeMapping=feedbackMapping(source,actor)
 if(source.records.length>importBounds.records)throw new NativeError(`Saved history including derived contributors has ${source.records.length} records; the limit is ${importBounds.records}. No history was applied.`,413)
 const claims=new Map<string,{identity:string;source_hash:string;mapping_version:string;effects_hash:string}>()
 for(let start=0;start<source.records.length;start+=500){
  const ids=source.records.slice(start,start+500).map(row=>sourceIdentity(context.destination,context.namespace,row.kind,row.sourceId))
  const {results}=await context.storage.database.prepare('SELECT identity,source_hash,mapping_version,effects_hash FROM ik_sources WHERE identity IN (SELECT value FROM json_each(?))').bind(JSON.stringify(ids)).all<{identity:string;source_hash:string;mapping_version:string;effects_hash:string}>()
  for(const row of results)claims.set(row.identity,row)
 }
 const claimed=(record:SourceRecord)=>claims.get(sourceIdentity(context.destination,context.namespace,record.kind,record.sourceId))
 const joined=await joinedPeople(context.storage.database as unknown as D1Database)
 const repeated=joined?await repeatedByJoin(context.storage.database as unknown as D1Database,joined,source.records.filter(record=>!claimed(record)),record=>nativeMapping.map(record).effects):new Set<string>()
 const mapping={version:nativeMapping.version,map:(record:typeof source.records[number])=>{
  const mapped=nativeMapping.map(record),prior=claimed(record)
  if(!prior)return joined?{...mapped,effects:joined.redirect(mapped.effects)}:mapped
  if(prior.source_hash===record.payloadHash&&prior.mapping_version===nativeMapping.version&&prior.effects_hash===sha256(canonicalJson(mapped.effects)))return mapped
  // A job applied by an earlier version, or before a later join of its people, keeps the rows and the evidence label it was applied with.
  const withoutContribution=withoutMergedContribution(mapped.effects),joins=joined&&!mapped.rejection?Array.from({length:joined.longest},(_,step)=>joined.redirect(mapped.effects,step+1)):[]
  for(const earlier of [withoutLabelNamespace(mapped.effects,context.namespace),withoutContribution,withoutLabelNamespace(withoutContribution,context.namespace),...joins])if(prior.source_hash===record.payloadHash&&prior.mapping_version===nativeMapping.version&&prior.effects_hash===sha256(canonicalJson(earlier)))return {...mapped,effects:earlier}
  return {effects:[],rejection:'Previously imported source identity changed. Automatic updates are refused.'}
 }}
 let ordinary:ImportPlan|undefined,stream:ImportStreamPlan|undefined,legacyFingerprint:string|undefined
 const distinct=distinctRecords(source.records)
 const isRepeated=(record:SourceRecord)=>repeated.has(record.kind+'\0'+record.sourceId)
 const alreadyHere=await finishedRecords(distinct.records.filter(record=>!isRepeated(record)),record=>Boolean(claimed(record))&&!mapping.map(record).rejection,context)
 // What a joined person already has is left out whole: a saved plan would keep their name and address where erasing them finds no record.
 for(const record of repeated)alreadyHere.add(record)
 if(alreadyHere.size){const late=(record:typeof source.records[number])=>!alreadyHere.has(record.kind+'\0'+record.sourceId);source.records=source.records.filter(late);distinct.records=distinct.records.filter(late)}
 // Mapping input belongs to the mapper only. Base persists the entire supplied
 // source object, including unknown properties, so construct its public shape.
 const retainedSource={records:source.records,artifacts:source.artifacts,diagnostics:source.diagnostics}
 const artifacts=source.artifacts,diagnostics=[...source.diagnostics]
 if(distinct.differing.length)throw new FeedbackSourceError(`Saved history holds two different versions of ${distinct.differing.length} ${distinct.differing.length===1?'record':'records'}: the source changed while its pages were being saved. Save these again and keep one version of each. No history was applied.`,distinct.differing.map(item=>`${item.kind} ${item.sourceId}`))
 // A late import saves files that also name people who came earlier. Its originals are kept
 // as a bundle, which erasing any of those people withdraws (erasure-work.ts).
 if(source.records.length<=200&&!alreadyHere.size){
  ordinary=await planD1Import(retainedSource,mapping,context)
  if(!policy.enabled)legacyFingerprint=planFingerprint({...ordinary,source:{...ordinary.source,options:input} as typeof ordinary.source})
  // Base's stream partitioner bounds expanded pages at this working-set size.
  // Large files need that same bounded erasure path even below 200 records.
  if(canonicalSize(ordinary)>512*1024)ordinary=undefined
 }
 if(!ordinary){
  // A paged plan takes each record once. An identical row repeated by an overlapping page is that same record.
  stream=await planD1ImportStream({...retainedSource,records:distinct.records,diagnostics:[],artifacts:artifacts.map(artifact=>({...artifact,original:{status:'unavailable' as const,reason:'not-supplied' as const}}))},mapping,context)
  if(stream.pages.some(page=>Number(JSON.parse(page).expandedSize??JSON.parse(page).size)>importBounds.planBytes))throw new NativeError(`Normalized import plan exceeds the ${importBounds.planBytes}-byte page limit. No history was applied.`,413)
 }
 const accumulator=receiptAccumulator(),detail=detailsAccumulator()
 for(const plan of ordinary?[ordinary]:planIterable(stream!.pages)){accumulator.add(plan);detail.add(plan)}
 const receipt=accumulator.finish(),details={...detail.finish(),...(distinct.duplicates.length?{duplicates:distinct.duplicates}:{})}
 if(stream)receipt.unresolved.push(...diagnostics.filter(d=>d.code==='UNRESOLVED_REFERENCE').map(d=>({kind:d.kind!,sourceId:d.sourceId!,field:d.field!,target:d.message})))
 // Every kind of refusal has to be seen to be fixed, wherever in the source it is.
 const rows=[];let refusedRows=0
 for(const plan of ordinary?[ordinary]:planIterable(stream!.pages))for(const entry of plan.entries){if(entry.rejection?refusedRows++<200:rows.length<100)rows.push({kind:entry.source.kind,sourceId:entry.source.sourceId,applied:entry.effects.length,rejection:entry.rejection??null,omissions:entry.unmapped})}
 const metadata=ordinary??stream!.header
 const erasedRecords=await erasedPlanRecords(context.storage.database as unknown as D1Database,context.destination,ordinary?[ordinary]:planIterable(stream!.pages))
 return {alreadyHere:alreadyHere.size,erasedRecords,fingerprint:ordinary?.fingerprint??stream!.fingerprint,counts:metadata.counts,diagnostics:metadata.diagnostics.filter(d=>d.code!=='ORIGINAL_UNAVAILABLE').slice(0,100),rows,rowsTruncated:metadata.counts.unique>rows.length,receipt,details,ordinary,stream,artifacts,legacyFingerprint}
}
export type PreparedFeedback=Awaited<ReturnType<typeof prepareFeedback>>
export function previewResponse(value:PreparedFeedback){const {ordinary,stream,artifacts,legacyFingerprint,details,...response}=value;void ordinary;void stream;void artifacts;void legacyFingerprint;return {...response,receipt:{...response.receipt,...details}}}
