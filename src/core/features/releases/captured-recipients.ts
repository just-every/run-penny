import { capturedRecipientEligible } from '../notifications/captured-contacts'

/** Only structured contact associations linked to the target request count as capture. */
export const capturedCandidates = `SELECT DISTINCT n.requester_id,a.id AS address_id,r.id AS request_id,r.public_title AS title,r.slug,CASE WHEN a.verified_at IS NULL THEN 1 ELSE 0 END AS unverified
 FROM (
  SELECT l.request_id,e.requester_id FROM sources s JOIN request_evidence_links l ON l.request_id=s.request_id
  JOIN evidence_items e ON e.id=l.evidence_id WHERE e.requester_id IS NOT NULL
  UNION
  SELECT root.canonical_id,v.requester_id FROM sources s JOIN request_canonical_roots root ON root.canonical_id=s.request_id
  JOIN penny_proxy_votes v ON v.request_id=root.origin_id
 ) n JOIN requests r ON r.id=n.request_id JOIN boards b ON b.id=r.board_id
 LEFT JOIN requesters author ON author.id=r.author_requester_id JOIN requester_addresses a ON a.requester_id=n.requester_id
 WHERE ${capturedRecipientEligible} AND length(a.email)<=254 AND a.email GLOB '?*@?*.?*'
 AND a.email NOT GLOB '*[^!-~]*' AND a.email NOT GLOB '*@*@*'`
