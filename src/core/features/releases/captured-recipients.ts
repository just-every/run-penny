import { capturedRecipientEligible } from '../notifications/captured-contacts'

const currentEvidence = `e.withdrawn_at IS NULL
 AND NOT EXISTS(SELECT 1 FROM penny_browser_captures browser WHERE browser.evidence_id=e.id
  AND (browser.state!='done' OR browser.source_state IN('removed','purged')))
 AND NOT EXISTS(SELECT 1 FROM penny_survey_sources survey WHERE survey.evidence_id=e.id AND survey.source_state IN('removed','purged'))
 AND NOT EXISTS(SELECT 1 FROM penny_helpscout_captures help WHERE help.evidence_id=e.id AND help.source_state IN('removed','purged'))
 AND NOT EXISTS(SELECT 1 FROM penny_discord_sources discord WHERE discord.evidence_id=e.id AND discord.source_state IN('removed','purged'))`

function capturedAssociations(targets:string){
 // Public submissions and the free-text copies made by saved-file imports
 // carry authorship, while captured evidence supplies an outreach association.
 return `SELECT l.request_id,e.requester_id FROM (${targets}) target
  JOIN request_evidence_links l ON l.request_id=target.request_id JOIN evidence_items e ON e.id=l.evidence_id
  WHERE e.requester_id IS NOT NULL AND e.source_type NOT IN('portal_request','free_text') AND ${currentEvidence}
  UNION
  SELECT root.canonical_id,v.requester_id FROM (${targets}) target
  JOIN request_canonical_roots root ON root.canonical_id=target.request_id JOIN penny_proxy_votes v ON v.request_id=root.origin_id
  WHERE v.direct_vote_at IS NULL AND (v.evidence_id IS NULL OR EXISTS(SELECT 1 FROM evidence_items e WHERE e.id=v.evidence_id AND ${currentEvidence}))`
}

export const capturedAssociationStillCurrent = `EXISTS(
 SELECT 1 FROM (${capturedAssociations('SELECT r.id AS request_id')}) captured WHERE captured.requester_id=n.requester_id)`

/** Only structured contact associations linked to the target request count as capture. */
export const capturedCandidates = `SELECT DISTINCT n.requester_id,a.id AS address_id,r.id AS request_id,r.public_title AS title,r.slug,CASE WHEN a.verified_at IS NULL THEN 1 ELSE 0 END AS unverified
 FROM (${capturedAssociations('SELECT request_id FROM sources')}) n
 JOIN requests r ON r.id=n.request_id JOIN boards b ON b.id=r.board_id
 LEFT JOIN requesters author ON author.id=r.author_requester_id JOIN requester_addresses a ON a.requester_id=n.requester_id
 WHERE ${capturedRecipientEligible} AND length(a.email)<=254 AND a.email GLOB '?*@?*.?*'
 AND a.email NOT GLOB '*[^!-~]*' AND a.email NOT GLOB '*@*@*'`
