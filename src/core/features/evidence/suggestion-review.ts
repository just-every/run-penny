import { MutationError } from '@/core/app/operator-mutations'
import { audit } from '../decisions/write-support'
import { inboxRequestEligibility, inboxRequestSuggestions } from '../requests/suggestions'

export async function readEvidenceSuggestions(db:D1Database,id:string) {
 const evidence=await db.prepare(`SELECT e.id,v.wording FROM evidence_items e
   JOIN evidence_versions v ON v.id=(SELECT id FROM evidence_versions WHERE evidence_id=e.id ORDER BY version_number DESC LIMIT 1)
   WHERE e.id=?`).bind(id).first<{id:string;wording:string}>()
 if(!evidence)throw new MutationError(404,'Evidence not found.')
 return (await inboxRequestSuggestions(db,[evidence]))[id]
}

export async function reviewEvidenceSuggestion(db:D1Database,evidenceId:string,requestId:string,decision:'link'|'dismiss',actor:string,now:string) {
 const suggested=(await readEvidenceSuggestions(db,evidenceId)).some(request=>request.id===requestId)
 const linked='EXISTS (SELECT 1 FROM request_evidence_links WHERE evidence_id=?1 AND request_id=?2)'
 const dismissed='EXISTS (SELECT 1 FROM penny_evidence_suggestion_dismissals WHERE evidence_id=?1 AND request_id=?2)'
 const available=`?4=1 AND EXISTS (SELECT 1 FROM evidence_items WHERE id=?1)
   AND EXISTS (SELECT 1 FROM requests r JOIN boards b ON b.id=r.board_id WHERE r.id=?2 AND ${inboxRequestEligibility('r')})
   AND NOT ${linked} AND NOT ${dismissed}`
 const link=decision==='link',stance='supporting'
 const write=link
  ? `INSERT INTO request_evidence_links(evidence_id,request_id,created_at,stance) SELECT ?1,?2,?3,'supporting' WHERE ${available}`
  : `INSERT INTO penny_evidence_suggestion_dismissals(evidence_id,request_id,created_at) SELECT ?1,?2,?3 WHERE ${available}`
 // The first successful review wins. Retries leave the link, contribution,
 // dismissal and audit trail untouched, including a manual link's stance.
 const statements=[
  db.prepare(write).bind(evidenceId,requestId,now,Number(suggested)),
  audit(db,actor,'evidence',evidenceId,link?'evidence.linked':'evidence.suggestion_dismissed',now,
   {target:'request',targetId:requestId,...(link?{stance}:{}),source:'suggestion'},{ifChanged:true}),
 ]
 if(link)statements.push(db.prepare(`INSERT INTO request_evidence_contributions(evidence_id,request_id,created_at)
   SELECT ?,?,? WHERE changes()=1 ON CONFLICT DO NOTHING`).bind(evidenceId,requestId,now))
 statements.push(db.prepare(`SELECT ${linked} AS linked,${dismissed} AS dismissed`).bind(evidenceId,requestId))
 const result=await db.batch<{linked:number;dismissed:number}>(statements)
 const state=result.at(-1)?.results[0]
 if(!(link?state?.linked:state?.dismissed))throw new MutationError(409,'This suggestion is no longer available. Refresh the inbox.')
}
