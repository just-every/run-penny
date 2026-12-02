import { planD1Import,planD1ImportStream,canonicalJson,sha256 } from '../../../../base/modules/import-kit/src/d1/index'
import type { D1ImportContext,ImportPlan } from '../../../../base/modules/import-kit/src/d1/index'
import type { ImportStreamPlan } from '../../../../base/modules/import-kit/src/d1/streams'
import {planFingerprint} from '../../../../base/modules/import-kit/src/plan/index'
import { sourceIdentity } from '../../../../base/modules/import-kit/src/provenance/identity'
import { canonicalSize } from '../../../../base/modules/import-kit/src/provenance/canonical-stream'
import {importRoadmapRecord} from './status-roadmap'
import { feedbackMapping } from './mapping'
import { withoutLabelNamespace } from './mapping-support'
import { readSavedFeedback } from './source'
import { importBounds,type SavedFeedbackInput } from './types'
import { feedbackReceipt } from './receipt'
import { duplicateKind, duplicateReason, originalOccurrence, streamSourceRecords } from './stream-duplicates'
import { planIterable } from './bundle'
import { erasedPlanRecords } from './erasure-preview'
import { NativeError } from '../auth/native-tokens'
import {redactFeedbackSource,assertPrivateRoadmapSnapshot} from './redaction-source'
import type {ImportRedactionPolicy} from './redaction-policy'

export async function prepareFeedback(input:SavedFeedbackInput,context:D1ImportContext,actor:string,policy:ImportRedactionPolicy){
 const source=redactFeedbackSource(await readSavedFeedback(input),policy)
 const roadmap=await importRoadmapRecord(source,context.storage.database as unknown as D1Database)
 if(roadmap){assertPrivateRoadmapSnapshot(String((roadmap.payload as {before:string}).before),policy);source.records.push(roadmap)}
 const nativeMapping=feedbackMapping(source,actor)
 if(source.records.length>importBounds.records)throw new NativeError(`Saved history including derived contributors has ${source.records.length} records; the limit is ${importBounds.records}. No history was applied.`,413)
 type Claim={identity:string;source_hash:string;mapping_version:string;effects_hash:string;artifact:string|null;artifact_hash:string|null}
 const claims=new Map<string,Claim>()
 for(let start=0;start<source.records.length;start+=500){
  const ids=source.records.slice(start,start+500).map(row=>sourceIdentity(context.destination,context.namespace,row.kind,row.sourceId))
  const {results}=await context.storage.database.prepare(`SELECT s.identity,s.source_hash,s.mapping_version,s.effects_hash,
    json_extract(p.record_json,'$.location.artifact') artifact,json_extract(p.record_json,'$.artifactHash') artifact_hash
   FROM ik_sources s LEFT JOIN ik_provenance p ON p.job_id=s.job_id AND p.source_identity=s.identity AND p.destination=? AND p.reversed=0
   WHERE s.identity IN (SELECT value FROM json_each(?))`).bind(context.destination,JSON.stringify(ids)).all<Claim>()
  for(const row of results)claims.set(row.identity,row)
 }
 const mapping={version:nativeMapping.version,map:(record:typeof source.records[number])=>{
  if(record.kind===duplicateKind)return {effects:[],unmapped:[{reason:duplicateReason}]}
  const mapped=nativeMapping.map(record),prior=claims.get(sourceIdentity(context.destination,context.namespace,record.kind,record.sourceId))
  if(!prior)return mapped
  if(prior.source_hash===record.payloadHash&&prior.mapping_version===nativeMapping.version){
   if(prior.effects_hash===sha256(canonicalJson(mapped.effects)))return mapped
   // Repagination changes the containing file. Reuse only if the whole effect
   // still matches the original decision with its original evidence location.
   const original=prior.artifact&&prior.artifact_hash
    ?nativeMapping.map({...record,artifactHash:prior.artifact_hash,location:{...record.location,artifact:prior.artifact}}):mapped
   if(prior.effects_hash===sha256(canonicalJson(original.effects)))return original
   const earlier=withoutLabelNamespace(original.effects,context.namespace)
   if(prior.effects_hash===sha256(canonicalJson(earlier)))return {...original,effects:earlier}
  }
  return {effects:[],rejection:'Previously imported source identity changed. Automatic updates are refused.'}
 }}
 let ordinary:ImportPlan|undefined,stream:ImportStreamPlan|undefined,legacyFingerprint:string|undefined
 // Mapping input belongs to the mapper only. Base persists the entire supplied
 // source object, including unknown properties, so construct its public shape.
 const retainedSource={records:source.records,artifacts:source.artifacts,diagnostics:source.diagnostics}
 const artifacts=source.artifacts,diagnostics=[...source.diagnostics]
 if(source.records.length<=200){
  ordinary=await planD1Import(retainedSource,mapping,context)
  if(!policy.enabled)legacyFingerprint=planFingerprint({...ordinary,source:{...ordinary.source,options:input} as typeof ordinary.source})
  // Base's stream partitioner bounds expanded pages at this working-set size.
  // Large files need that same bounded erasure path even below 200 records.
  if(canonicalSize(ordinary)>512*1024)ordinary=undefined
 }
 if(!ordinary){
  stream=await planD1ImportStream({...retainedSource,records:streamSourceRecords(retainedSource.records),diagnostics:[],artifacts:artifacts.map(artifact=>({...artifact,original:{status:'unavailable' as const,reason:'not-supplied' as const}}))},mapping,context)
  if(stream.pages.some(page=>Number(JSON.parse(page).expandedSize??JSON.parse(page).size)>importBounds.planBytes))throw new NativeError(`Normalized import plan exceeds the ${importBounds.planBytes}-byte page limit. No history was applied.`,413)
 }
 const plans=ordinary?[ordinary]:planIterable(stream!.pages),receipt=feedbackReceipt(plans)
 if(stream)receipt.unresolved.push(...diagnostics.filter(d=>d.code==='UNRESOLVED_REFERENCE').map(d=>({kind:d.kind!,sourceId:d.sourceId!,field:d.field!,target:d.message})))
 const rows=[]
 for(const plan of ordinary?[ordinary]:planIterable(stream!.pages))for(const entry of plan.entries){
  const record=originalOccurrence(entry.source)
  if(rows.length<100)rows.push({kind:record.kind,sourceId:record.sourceId,applied:entry.effects.length,rejection:entry.rejection??null,omissions:entry.unmapped})
 }
 const metadata=ordinary??stream!.header
 const previewDiagnostics=stream?[...diagnostics,...metadata.diagnostics]:metadata.diagnostics
 const boundedDiagnostics=[...previewDiagnostics.filter(d=>d.code==='PARTIAL_HISTORY'),...previewDiagnostics.filter(d=>d.code!=='PARTIAL_HISTORY'&&d.code!=='ORIGINAL_UNAVAILABLE')].slice(0,100)
 const counts={...metadata.counts}
 if(stream&&counts.byKind[duplicateKind]){
  const duplicates=counts.byKind[duplicateKind],byKind={...counts.byKind}
  delete byKind[duplicateKind]
  Object.assign(counts,{byKind,duplicates,unique:counts.unique-duplicates,unmapped:counts.unmapped-duplicates})
 }
 const erasedRecords=await erasedPlanRecords(context.storage.database as unknown as D1Database,context.destination,ordinary?[ordinary]:planIterable(stream!.pages))
 return {erasedRecords,fingerprint:ordinary?.fingerprint??stream!.fingerprint,counts,diagnostics:boundedDiagnostics,rows,rowsTruncated:metadata.counts.unique>rows.length,receipt,ordinary,stream,artifacts,legacyFingerprint}
}
export type PreparedFeedback=Awaited<ReturnType<typeof prepareFeedback>>
export function previewResponse(value:PreparedFeedback){const {ordinary,stream,artifacts,legacyFingerprint,...response}=value;void ordinary;void stream;void artifacts;void legacyFingerprint;return response}
