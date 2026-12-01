import { activeSubscription } from './subscription'
import { eligibleRecipient } from '../notifications/eligibility'
/** SQL runs in the publication transaction. Sources expose request_id. */
export function recipientSelection(source:string,subscriptions=false):string {
 return `WITH sources AS MATERIALIZED (${source}), candidates AS MATERIALIZED (
 SELECT DISTINCT f.requester_id AS requester_id,a.id AS address_id,r.id AS request_id,r.public_title AS title,r.slug,
 (SELECT MIN(p.granted_at) FROM requester_update_permissions p JOIN request_canonical_roots root ON root.origin_id=p.request_id
 WHERE p.requester_id=f.requester_id AND p.requester_address_id=a.id AND p.revoked_at IS NULL AND root.canonical_id=r.id) AS granted_at
 FROM sources targets JOIN requests r ON r.id=targets.request_id JOIN boards b ON b.id=r.board_id
 LEFT JOIN requesters author ON author.id=r.author_requester_id JOIN request_follows f ON f.request_id=r.id
 JOIN requester_addresses a ON a.requester_id=f.requester_id
 JOIN (SELECT id AS requester_id FROM requesters) n ON n.requester_id=f.requester_id WHERE ${eligibleRecipient}
 ${subscriptions?`UNION ALL SELECT a.requester_id,a.id,NULL,NULL,NULL,
 (SELECT MIN(p.granted_at) FROM requester_update_permissions p WHERE p.requester_address_id=a.id AND p.source='subscription' AND p.request_id IS NULL AND p.revoked_at IS NULL AND p.suppressed_at IS NULL)
 FROM requester_addresses a JOIN (SELECT id AS requester_id,blocked_at FROM requesters) n ON n.requester_id=a.requester_id
 WHERE EXISTS(SELECT 1 FROM sources) AND a.verified_at IS NOT NULL AND a.suppressed_at IS NULL AND n.blocked_at IS NULL
 AND NOT EXISTS(SELECT 1 FROM requester_identity_merges WHERE source_requester_id=n.requester_id)
 AND NOT EXISTS(SELECT 1 FROM requester_notification_preferences WHERE requester_id=n.requester_id AND muted_at IS NOT NULL)
 AND ${activeSubscription}`:''}
 ), chosen AS (SELECT *,ROW_NUMBER() OVER(PARTITION BY requester_id ORDER BY granted_at,address_id,request_id) AS priority FROM candidates)
 SELECT c.* FROM candidates c JOIN chosen a ON a.requester_id=c.requester_id AND a.priority=1 AND a.address_id=c.address_id`
}
export const activeMappings=`SELECT m.request_id FROM roadmap_request_mappings m JOIN requests r ON r.id=m.request_id
 WHERE m.approved_at IS NOT NULL AND m.withdrawn_at IS NULL`

export function releaseRecipientStatements(db:D1Database,versionId:string,claim:string,now:string):D1PreparedStatement[] {
 const source=`SELECT target.request_id FROM (
  SELECT version_id,request_id FROM release_target_snapshots
  UNION SELECT version_id,request_id FROM release_request_targets
 ) target JOIN release_versions v ON v.id=target.version_id WHERE v.id=? AND v.publication_claim=?`
 const recipients=recipientSelection(source,true)
 const matchedRecipients=`FROM (${recipients}) c JOIN release_recipient_snapshots s
  ON s.release_version_id=? AND s.requester_id=c.requester_id AND s.requester_address_id=c.address_id`
 return [
  db.prepare(`INSERT INTO release_recipient_snapshots(id,release_version_id,requester_id,requester_address_id,request_id,recipient_email,verification_epoch,created_at,updated_at)
   SELECT lower(hex(randomblob(16))),?,c.requester_id,c.address_id,MIN(c.request_id),a.email,a.verification_epoch,?,?
   FROM (${recipients}) c JOIN requester_addresses a ON a.id=c.address_id GROUP BY c.requester_id,c.address_id`).bind(versionId,now,now,versionId,claim),
  db.prepare(`INSERT INTO release_recipient_contexts(snapshot_id,request_id,roadmap_item_id,title,slug,created_at,updated_at)
   SELECT s.id,c.request_id,t.roadmap_item_id,c.title,c.slug,?,? ${matchedRecipients}
   JOIN release_target_snapshots t ON t.version_id=s.release_version_id AND t.request_id=c.request_id`).bind(now,now,versionId,claim,versionId),
  db.prepare(`INSERT INTO release_request_contexts(snapshot_id,request_id,title,slug,created_at,updated_at)
   SELECT s.id,c.request_id,c.title,c.slug,?,? ${matchedRecipients}
   JOIN release_request_targets t ON t.version_id=s.release_version_id AND t.request_id=c.request_id`).bind(now,now,versionId,claim,versionId),
 ]
}
