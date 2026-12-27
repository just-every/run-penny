import { voteImportanceSql } from './vote-importance'
import { mergeStanceSql } from './contributions'
import { nativeProxyPredicate } from './proxy-votes'
// A UserVoice proxy vote stays visibly proxy; a supporter with any unmarked
// origin vote is shown unmarked. Native and Canny votes have no source type.
const supporterOrigins = (type: string) => `EXISTS(SELECT 1 FROM request_vote_supporter_types t JOIN request_canonical_roots root ON root.origin_id = t.request_id WHERE root.canonical_id = v.request_id AND t.requester_id = v.requester_id AND t.supporter_type = '${type}')`
const supporterType = `CASE WHEN ${supporterOrigins('unmarked')} THEN 'unmarked' WHEN ${supporterOrigins('proxy')} THEN 'proxy' END`

/** Whoever wrote note n: the agent that prepared it, or operator o. */
export const noteAuthor = `COALESCE((SELECT json_extract(a.details_json,'$.preparedBy.label') FROM audit_entries a WHERE a.action='agent.tool' AND a.entity_id=n.id ORDER BY a.occurred_at DESC,a.id DESC LIMIT 1),o.display_name)`

export type RequestMerge = {
  id: string
  sourceId: string
  sourceTitle: string
  sourceSlug: string
  sourceBoard: string
  targetId: string
  targetTitle: string
  targetSlug: string
  canonicalId: string
  canonicalTitle: string
  canonicalSlug: string
  mergedAt: string
  unmergedAt: string | null
  hasStanceHistory: number
  inRestoredGroup: number
  restoredVotes: number | null
  remainingVotes: number | null
  groupVotes: number | null
}

export type MergeEvidence = {
  id: string
  linkedRequests: number
  sourceType: string
  sourceLabel: string | null
  observedAt: string
  stance: 'supporting' | 'contradicting' | null
}

/** Only the bound, page-scoped request selection is supplied by the reader. */
export function requestContextRowsSql(requestIdsSql: string) {
  return {
    // A merged card disappears from the ordinary queue. Its surviving request
    // must show every active edge, even those whose direct parent also moved.
    // Closed edges remain history on the two requests that were joined.
    // Only calculate a split on the duplicate being reviewed. Count each
    // voter independently on each side, just as projectContributions does.
    mergeHistory: `WITH RECURSIVE selected AS (
        SELECT origin_id,canonical_id FROM request_canonical_roots WHERE origin_id IN (${requestIdsSql})
      ), restored(context_id,member_id) AS (
        SELECT origin_id,origin_id FROM selected WHERE origin_id<>canonical_id
        UNION ALL
        SELECT r.context_id,child.id FROM restored r JOIN requests child ON child.merged_into_request_id=r.member_id
      ), members AS (
        SELECT s.origin_id,s.canonical_id,member.origin_id AS member_id,r.member_id IS NOT NULL AS restores
        FROM selected s JOIN request_canonical_roots member ON member.canonical_id=s.canonical_id
        LEFT JOIN restored r ON r.context_id=s.origin_id AND r.member_id=member.origin_id
      ), votes AS (
        SELECT g.origin_id,COUNT(DISTINCT v.requester_id) AS groupVotes,
          COUNT(DISTINCT v.requester_id) FILTER (WHERE g.restores) AS restoredVotes,
          COUNT(DISTINCT v.requester_id) FILTER (WHERE NOT g.restores) AS remainingVotes
        FROM members g JOIN requests r ON r.id=g.member_id
        LEFT JOIN request_vote_contributions v ON v.request_id=r.id AND r.withdrawn_at IS NULL
        WHERE g.origin_id<>g.canonical_id GROUP BY g.origin_id
      ), related AS (
        SELECT g.origin_id,g.canonical_id,m.id,g.restores FROM members g
        JOIN request_merges m ON m.source_request_id=g.member_id AND m.unmerged_at IS NULL
        UNION ALL
        SELECT s.origin_id,s.canonical_id,m.id,0 FROM selected s JOIN request_merges m
          ON (m.source_request_id=s.origin_id OR m.target_request_id=s.origin_id) AND m.unmerged_at IS NOT NULL
      )
      SELECT related.origin_id AS contextRequestId,m.id,m.merged_at AS mergedAt,m.unmerged_at AS unmergedAt,
        source.id AS sourceId,source.title AS sourceTitle,source.slug AS sourceSlug,board.name AS sourceBoard,
        target.id AS targetId,target.title AS targetTitle,target.slug AS targetSlug,
        canonical.id AS canonicalId,canonical.title AS canonicalTitle,canonical.slug AS canonicalSlug,
        related.restores AS inRestoredGroup,votes.groupVotes,votes.restoredVotes,votes.remainingVotes,
        EXISTS(SELECT 1 FROM audit_entries a WHERE a.entity_type='request' AND a.entity_id=source.id
          AND a.action='request.merged' AND json_extract(a.details_json,'$.mergeId')=m.id
          AND json_type(a.details_json,'$.sourceContradictions')='array') AS hasStanceHistory
      FROM related JOIN request_merges m ON m.id=related.id
      JOIN requests source ON source.id=m.source_request_id JOIN boards board ON board.id=source.board_id
      JOIN requests target ON target.id=m.target_request_id JOIN requests canonical ON canonical.id=related.canonical_id
      LEFT JOIN votes ON votes.origin_id=related.origin_id AND votes.origin_id=source.id AND m.unmerged_at IS NULL
      ORDER BY COALESCE(m.unmerged_at,m.merged_at) DESC,m.id DESC`,
    // Only live contributions can appear here. A transfer receipt alone must
    // never bring back an item or make an inherited link look like a direct one.
    mergeEvidence: `WITH selected AS (
        SELECT origin_id,canonical_id FROM request_canonical_roots r
        WHERE origin_id IN (${requestIdsSql}) AND EXISTS(SELECT 1 FROM request_merges h
          WHERE h.source_request_id=r.origin_id OR h.target_request_id=r.origin_id)
      ), sources AS (
        SELECT c.request_id,c.evidence_id,
          COUNT(*) OVER (PARTITION BY r.canonical_id,c.evidence_id) AS linkedRequests
        FROM request_evidence_contributions c JOIN request_canonical_roots r ON r.origin_id=c.request_id
        WHERE r.canonical_id IN (SELECT canonical_id FROM selected)
      )
      SELECT c.request_id AS contextRequestId,c.linkedRequests,e.id,e.source_type AS sourceType,
        e.source_label AS sourceLabel,e.observed_at AS observedAt,
        COALESCE(l.stance,${mergeStanceSql('c.request_id','m.id','c.evidence_id')}) AS stance
      FROM sources c JOIN evidence_items e ON e.id=c.evidence_id
      LEFT JOIN request_evidence_links l ON l.request_id=c.request_id AND l.evidence_id=c.evidence_id
      LEFT JOIN request_merges m ON m.source_request_id=c.request_id AND m.unmerged_at IS NULL
      WHERE c.request_id IN (SELECT origin_id FROM selected)
      ORDER BY e.observed_at DESC,e.id`,
    voters: `SELECT v.request_id AS contextRequestId,r.id,r.display_name AS displayName,v.created_at AS votedAt,${supporterType} AS supporterType,${nativeProxyPredicate()} AS nativeProxy,${voteImportanceSql()} AS importance,
      (SELECT json_group_array(json_object('recorderId',proxy.recorder_operator_id,'recorderName',o.display_name,'source',proxy.source,'sourceUrl',proxy.source_url,'evidenceId',proxy.evidence_id,'recordedAt',proxy.created_at,'directVoteAt',proxy.direct_vote_at))
       FROM penny_proxy_votes proxy JOIN request_canonical_roots root ON root.origin_id=proxy.request_id JOIN operators o ON o.id=proxy.recorder_operator_id WHERE root.canonical_id=v.request_id AND proxy.requester_id=v.requester_id) AS proxyAttributionsJson,a.email,account.id AS accountId,account.slug AS accountSlug,account.name AS accountName
      FROM request_votes v JOIN requesters r ON r.id=v.requester_id AND r.blocked_at IS NULL
      LEFT JOIN requester_addresses a ON a.requester_id=r.id AND a.verified_at IS NOT NULL
      LEFT JOIN requester_account_links ral ON ral.requester_id=r.id LEFT JOIN accounts account ON account.id=ral.account_id
      WHERE v.request_id IN (${requestIdsSql}) ORDER BY r.id,a.id,account.id`,
    accounts: `SELECT DISTINCT requested.id AS contextRequestId,a.id,a.slug,a.name FROM requests requested JOIN accounts a ON
      EXISTS(SELECT 1 FROM evidence_items e JOIN request_evidence_links l ON l.evidence_id=e.id WHERE e.account_id=a.id AND l.request_id=requested.id)
      OR EXISTS(SELECT 1 FROM requester_account_links l JOIN request_votes v ON v.requester_id=l.requester_id JOIN requesters voter ON voter.id=v.requester_id AND voter.blocked_at IS NULL WHERE l.account_id=a.id AND v.request_id=requested.id)
      WHERE requested.id IN (${requestIdsSql}) ORDER BY a.name`,
    notes: `SELECT n.request_id AS contextRequestId,n.*,${noteAuthor} AS operator_display_name,d.name AS receiver_name FROM request_notes n
      LEFT JOIN operators o ON o.id=n.operator_id LEFT JOIN penny_integration_receipts r ON r.note_id=n.id
      LEFT JOIN penny_integration_destinations d ON r.namespace='penny-inbound:'||d.id
      WHERE n.request_id IN (${requestIdsSql}) ORDER BY n.created_at,n.id`,
    comments: `SELECT comment.request_id AS contextRequestId,comment.*,requester.display_name AS requester_display_name
      FROM request_comments comment LEFT JOIN requesters requester ON requester.id=comment.requester_id
      WHERE comment.request_id IN (${requestIdsSql}) ORDER BY comment.created_at,comment.id`,
    edits: `SELECT request_id AS contextRequestId,* FROM request_content_submissions WHERE is_initial=0 AND request_id IN (${requestIdsSql}) ORDER BY created_at,id`,
    attachments: `SELECT request_id AS contextRequestId,* FROM attachments WHERE request_id IN (${requestIdsSql}) ORDER BY created_at,id`,
    commentEdits: `SELECT comments.request_id AS contextRequestId,edits.* FROM request_comment_edits edits JOIN request_comments comments ON comments.id=edits.comment_id
      WHERE comments.request_id IN (${requestIdsSql}) ORDER BY edits.created_at,edits.id`,
    appeals: `SELECT request_id AS contextRequestId,* FROM request_moderation_appeals WHERE request_id IN (${requestIdsSql}) ORDER BY created_at,id`,
    uploads: `SELECT request_id AS contextRequestId,id,original_filename,writing FROM request_attachment_uploads WHERE request_id IN (${requestIdsSql}) ORDER BY created_at`,
    tags: `SELECT ta.request_id AS contextRequestId,t.id,t.name FROM request_tag_assignments ta JOIN tags t ON t.id=ta.tag_id
      WHERE ta.request_id IN (${requestIdsSql}) ORDER BY t.name`,
    votesByAccount: `SELECT v.request_id AS contextRequestId,a.id AS accountId,a.slug,a.name,count(DISTINCT v.requester_id) AS voteCount
      FROM request_votes v JOIN requesters r ON r.id=v.requester_id AND r.blocked_at IS NULL
      JOIN requester_account_links l ON l.requester_id=r.id JOIN accounts a ON a.id=l.account_id
      WHERE v.request_id IN (${requestIdsSql}) GROUP BY v.request_id,a.id ORDER BY a.name`,
  }
}

export type RequestContextRowName = keyof ReturnType<typeof requestContextRowsSql>
