import { publicRequestPredicate } from '../requests/publication-predicate'
import { requestStatusExpression } from '../requests/status-sql'
import { statusPublicationStatements } from '../requests/status-publication'
import { publicationActor,type PublicationActor } from './publication-actor'

const requestVisibilityJoins = `JOIN boards b ON b.id=r.board_id
 LEFT JOIN requesters author ON author.id=r.author_requester_id`
const publicRequests = `requests r ${requestVisibilityJoins}`
export const visibleReleaseRequest = `${publicRequestPredicate} AND b.archived_at IS NULL`
export const visibleReleaseRequestIds = `SELECT r.id FROM ${publicRequests} WHERE ${visibleReleaseRequest}`

export interface ReleaseRequestTarget {id:string; slug:string; title:string|null; status:string|null}

export async function releaseRequestChoices(db:D1Database) {
 return (await db.prepare(`SELECT r.id,r.slug,r.public_title AS title,${requestStatusExpression} AS status
 FROM ${publicRequests} WHERE ${visibleReleaseRequest} ORDER BY title,r.id`).all<ReleaseRequestTarget>()).results
}

export async function releaseRequestTargets(db:D1Database,versionId:string) {
 return (await db.prepare(`SELECT r.id,r.slug,r.public_title AS title,
 CASE WHEN ${visibleReleaseRequest} THEN ${requestStatusExpression} END AS status
 FROM release_request_targets t JOIN requests r ON r.id=t.request_id ${requestVisibilityJoins}
 WHERE t.version_id=? ORDER BY title,r.id`)
 .bind(versionId).all<ReleaseRequestTarget>()).results
}

export function shipReleaseRequests(db:D1Database,targets:ReleaseRequestTarget[],versionId:string,claim:string,authorId:string,now:string,actor?:PublicationActor) {
 const operatorId=typeof actor==='string'?actor:actor?.operatorId??authorId
 return targets.flatMap(target=>statusPublicationStatements(db,target.id,{
  operatorId,status:'shipped',body:'',pinned:false,now,
 },{
  audit:publicationActor(actor,'release.publication'),notifyRequesters:false,
  sql:`EXISTS(SELECT 1 FROM release_versions v JOIN releases release ON release.id=v.release_id
   JOIN release_request_targets t ON t.version_id=v.id
   WHERE v.id=? AND v.publication_claim=? AND release.mark_linked_requests_shipped=1 AND t.request_id=r.id)
   AND ${requestStatusExpression}!='shipped'`,
  values:[versionId,claim],
 }))
}

export async function publicReleaseRequests(db:D1Database,slug:string) {
 return (await db.prepare(`SELECT r.slug,r.public_title AS title FROM releases release
 JOIN release_versions v ON v.id=release.current_version_id
 JOIN release_request_targets t ON t.version_id=COALESCE(v.original_publication_version_id,v.id)
 JOIN requests r ON r.id=t.request_id ${requestVisibilityJoins}
 WHERE release.slug=? AND release.state='published' AND ${visibleReleaseRequest} ORDER BY title,r.id`)
 .bind(slug).all<{slug:string;title:string}>()).results
}
