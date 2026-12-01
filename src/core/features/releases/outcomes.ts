import { z } from 'zod'
import { MutationError } from '@/core/app/operator-mutations'
import type { DatabaseConnection } from '@/core/platform/database'
import type { RequesterIdentity } from '../auth/requester'
import { requesterWrite } from '../requests/write-admission'
import { createUlid } from '@/core/shared/ulid'
export const outcomeSchema=z.object({targetId:z.string().min(1),outcome:z.enum(['adopted','partly_adopted','not_yet'])}).strict()
export type OutcomeInput=z.infer<typeof outcomeSchema>
export interface RequesterReleaseOutcomes {prompt:string;targets:{targetId:string;title:string;outcome:OutcomeInput['outcome']|null;revisionNumber:number|null}[]}
export interface OutcomeCounts {adopted:number;partlyAdopted:number;notYet:number;responses:number;snapshotRecipients:number;coverage:number}
interface ReportTarget {targetId:string;title:string;roadmapSlug:string|null;roadmapTitle:string|null;decisionId:string|null;decisionSlug:string|null}
export interface ReleaseOutcomeReport {publicationVersionId:string;whole:OutcomeCounts;targets:(OutcomeCounts&ReportTarget)[];responses:{id:string;requesterId:string;displayName:string;targetId:string;outcome:OutcomeInput['outcome'];revisionNumber:number;updatedAt:string;snapshotId:string;contexts:{requestId:string|null;requestSlug:string|null;evidenceId:string|null;roadmapId:string|null;roadmapSlug:string|null;decisionId:string|null;decisionSlug:string|null}[]}[]}
async function publication(db:D1Database,slug:string){
 const row=await db.prepare(`SELECT COALESCE(v.original_publication_version_id,v.id) AS id,v.outcome_prompt AS prompt FROM releases r JOIN release_versions v ON v.id=r.current_version_id WHERE r.slug=? AND r.state='published' AND v.snapshot_sealed_at IS NOT NULL`).bind(slug).first<{id:string;prompt:string}>()
 if(!row)throw new MutationError(404,'Published release not found.')
 return row
}
// Publication fixes the release-level targets through the draft/publish boundary.
// Per-request target snapshots are personal context: erasure may remove every
// one without removing the independently approved roadmap/decision target.
const publicationTargets=`SELECT v.id AS version_id,t.roadmap_item_id,t.decision_id,t.public_title
 FROM release_versions v JOIN release_targets t ON t.release_id=v.release_id WHERE v.snapshot_sealed_at IS NOT NULL`
const identities=`WITH RECURSIVE lineage(origin_id,requester_id) AS (
 SELECT id,id FROM requesters UNION SELECT lineage.origin_id,m.target_requester_id
 FROM requester_identity_merges m JOIN lineage ON m.source_requester_id=lineage.requester_id
), requester_roots AS (SELECT origin_id,requester_id FROM lineage WHERE NOT EXISTS(
 SELECT 1 FROM requester_identity_merges m WHERE m.source_requester_id=lineage.requester_id))`
const latest=`NOT EXISTS(SELECT 1 FROM penny_release_outcomes newer JOIN requester_roots root ON root.origin_id=newer.requester_id
 WHERE newer.release_version_id=o.release_version_id AND newer.target_id=o.target_id
 AND root.requester_id=(SELECT requester_id FROM requester_roots WHERE origin_id=o.requester_id)
 AND (newer.updated_at>o.updated_at OR (newer.updated_at=o.updated_at AND
 (newer.revision_number>o.revision_number OR (newer.revision_number=o.revision_number AND newer.id>o.id)))))`
const directRequestId=(targetId:string|null)=>targetId?.startsWith('request:')?targetId.slice('request:'.length):null
function recipientQuery(versionId:string,identity:RequesterIdentity,targetId:string|null){
 // Merges combine current answers without rewriting either publication history.
 // The most recently changed answer wins, and later revisions retain its original
 // recipient key/context. An unanswered target starts at the first snapshot.
 return {sql:`${identities} SELECT s.id,s.requester_id AS requesterId FROM release_recipient_snapshots s
 JOIN requester_roots root ON root.origin_id=s.requester_id
 LEFT JOIN penny_release_outcomes o ON o.release_version_id=s.release_version_id AND o.requester_id=s.requester_id
  AND o.target_id=? AND ${latest}
 WHERE s.release_version_id=? AND root.requester_id=? AND (? IS NULL OR EXISTS(
  SELECT 1 FROM release_request_contexts context WHERE context.snapshot_id=s.id AND context.request_id=?)) ORDER BY (o.id IS NOT NULL) DESC,s.created_at,s.id LIMIT 1`,
 values:[targetId,versionId,identity.requesterId,directRequestId(targetId),directRequestId(targetId)]}
}
async function publicationRecipient(db:D1Database,versionId:string,identity:RequesterIdentity,targetId:string|null=null){
 const query=recipientQuery(versionId,identity,targetId)
 const recipient=await db.prepare(query.sql).bind(...query.values).first<{id:string;requesterId:string}>()
 if(!recipient)throw new MutationError(404,'You were not a recipient of this release.')
 return recipient
}
export async function requesterOutcomes(db:D1Database,slug:string,identity:RequesterIdentity):Promise<RequesterReleaseOutcomes>{
 const version=await publication(db,slug)
 await publicationRecipient(db,version.id,identity)
 const targets=await db.prepare(`${identities}, direct_targets AS (
  SELECT 'request:'||c.request_id AS target_id,c.title,
   ROW_NUMBER() OVER(PARTITION BY c.request_id ORDER BY s.created_at,s.id) AS priority
  FROM release_request_contexts c JOIN release_recipient_snapshots s ON s.id=c.snapshot_id
  JOIN requester_roots root ON root.origin_id=s.requester_id WHERE root.requester_id=?1 AND s.release_version_id=?2
 ), targets AS (
  SELECT roadmap_item_id AS target_id,public_title AS title FROM (${publicationTargets}) WHERE version_id=?2
  UNION ALL SELECT target_id,title FROM direct_targets WHERE priority=1
 ) SELECT t.target_id AS targetId,t.title,o.outcome,o.revision_number AS revisionNumber FROM targets t
 LEFT JOIN penny_release_outcomes o ON o.release_version_id=?2 AND o.target_id=t.target_id
 AND o.requester_id IN(SELECT origin_id FROM requester_roots WHERE requester_id=?1) AND ${latest}
 ORDER BY t.target_id`).bind(identity.requesterId,version.id).all<RequesterReleaseOutcomes['targets'][number]>()
 return {prompt:version.prompt||'Have you adopted this update?',targets:targets.results}
}
export async function recordOutcome(database:DatabaseConnection,slug:string,identity:RequesterIdentity,input:OutcomeInput){
 const db=database.binding,version=await publication(db,slug),now=new Date().toISOString()
 const recipient=await publicationRecipient(db,version.id,identity,input.targetId),query=recipientQuery(version.id,identity,input.targetId)
 const requestId=directRequestId(input.targetId)
 const scope=requestId!==null
  ?{sql:`EXISTS(SELECT 1 FROM (${query.sql}) s WHERE s.id=?)`,values:[...query.values,recipient.id]}
  :{sql:`EXISTS(SELECT 1 FROM (${query.sql}) s JOIN (${publicationTargets}) t ON t.version_id=? WHERE s.id=? AND t.roadmap_item_id=?)`,values:[...query.values,version.id,recipient.id,input.targetId]}
 if(!await db.prepare(`SELECT 1 WHERE ${scope.sql}`).bind(...scope.values).first())throw new MutationError(404,'This release target is not in your publication snapshot.')
 const destination=requestId!==null
  ?{table:'release_request_outcomes',columns:'snapshot_id,request_id',values:[recipient.id,requestId]}
  :{table:'release_outcomes',columns:'release_version_id,requester_id,roadmap_item_id',values:[version.id,recipient.requesterId,input.targetId]}
 const lineage=`FROM penny_release_outcomes WHERE release_version_id=? AND requester_id IN(SELECT origin_id FROM requester_roots WHERE requester_id=?) AND target_id=?`
 await requesterWrite(database,identity,[db.prepare(`${identities} INSERT INTO ${destination.table}(id,${destination.columns},outcome,revision_number,created_at,updated_at)
 SELECT ?,${destination.values.map(()=>'?').join(',')},?,COALESCE((SELECT MAX(revision_number) ${lineage}),0)+1,?,
 MAX(?,COALESCE((SELECT MAX(updated_at) ${lineage}),?))
 WHERE COALESCE((SELECT outcome FROM penny_release_outcomes WHERE release_version_id=? AND requester_id=? AND target_id=? ORDER BY revision_number DESC LIMIT 1),'')!=?`)
 .bind(createUlid(),...destination.values,input.outcome,version.id,identity.requesterId,input.targetId,now,now,version.id,identity.requesterId,input.targetId,now,version.id,recipient.requesterId,input.targetId,input.outcome)],scope)
 return requesterOutcomes(db,slug,identity)
}
export async function releaseOutcomeReport(db:D1Database,slug:string):Promise<ReleaseOutcomeReport>{
 const version=await publication(db,slug)
 const recipientCount=Number((await db.prepare('SELECT COUNT(*) AS n FROM release_recipient_snapshots WHERE release_version_id=?').bind(version.id).first<{n:number}>())!.n)
 const targets=(await db.prepare(`SELECT t.roadmap_item_id AS targetId,i.title AS title,i.slug AS roadmapSlug,i.title AS roadmapTitle,t.decision_id AS decisionId,d.slug AS decisionSlug
 FROM (${publicationTargets}) t JOIN roadmap_items i ON i.id=t.roadmap_item_id JOIN decisions d ON d.id=t.decision_id WHERE t.version_id=?1
 UNION ALL SELECT 'request:'||t.request_id,r.public_title,NULL,NULL,NULL,NULL FROM release_request_targets t
 JOIN requests r ON r.id=t.request_id WHERE t.version_id=?1 ORDER BY targetId`).bind(version.id).all<ReportTarget>()).results
 const raw=(await db.prepare(`${identities} SELECT o.id,o.requester_id AS requesterId,p.display_name AS displayName,o.target_id AS targetId,o.outcome,o.revision_number AS revisionNumber,o.updated_at AS updatedAt,s.id AS snapshotId,s.evidence_id AS evidenceId
 FROM penny_release_outcomes o JOIN release_recipient_snapshots s ON s.release_version_id=o.release_version_id AND s.requester_id=o.requester_id JOIN requesters p ON p.id=o.requester_id WHERE o.release_version_id=? AND ${latest} ORDER BY o.updated_at,o.id`).bind(version.id).all<Omit<ReleaseOutcomeReport['responses'][number],'contexts'>&{evidenceId:string|null}>()).results
 const responses=await Promise.all(raw.map(async({evidenceId,...row})=>{
  const target=targets.find(t=>t.targetId===row.targetId)!
  const contexts=(await db.prepare(`SELECT request_id AS requestId,slug AS requestSlug FROM penny_release_contexts
   WHERE snapshot_id=? AND COALESCE(roadmap_item_id,'request:'||request_id)=? ORDER BY request_id`).bind(row.snapshotId,row.targetId).all<{requestId:string;requestSlug:string}>()).results
  return {...row,contexts:(contexts.length?contexts:[{requestId:null,requestSlug:null}]).map(c=>({...c,evidenceId,roadmapId:target.roadmapSlug?target.targetId:null,roadmapSlug:target.roadmapSlug,decisionId:target.decisionId,decisionSlug:target.decisionSlug}))}
 }))
 const counts=(list:typeof raw):OutcomeCounts=>({adopted:list.filter(r=>r.outcome==='adopted').length,partlyAdopted:list.filter(r=>r.outcome==='partly_adopted').length,notYet:list.filter(r=>r.outcome==='not_yet').length,responses:list.length,snapshotRecipients:recipientCount,coverage:recipientCount?list.length/recipientCount:0})
 return {publicationVersionId:version.id,whole:counts(raw),targets:targets.map(t=>({...t,...counts(raw.filter(r=>r.targetId===t.targetId))})),responses}
}
