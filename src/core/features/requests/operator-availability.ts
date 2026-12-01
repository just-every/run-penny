import { requestStatusExpression, requestStatusSourceExpression } from './status-sql'
import { currentModerationRequest } from './moderation-claim'
import { publishedEditFrom } from './published-edits'
import { publicRequestPredicate } from './publication-predicate'

export type ModerationAvailability = 'current' | 'withdrawn' | 'merged' | 'inactive_author'
export interface RequestActions {
  moderation: boolean
  publish: boolean
  reverseDecline: boolean
  merge: boolean
  unmerge: boolean
}

/** History uses the same eligibility rule as the queue and moderation writes. */
export const moderationAvailabilitySql = (alias: string) => `CASE
  WHEN ${currentModerationRequest(alias)} THEN 'current'
  WHEN ${alias}.withdrawn_at IS NOT NULL THEN 'withdrawn'
  WHEN ${alias}.merged_into_request_id IS NOT NULL THEN 'merged'
  ELSE 'inactive_author' END`

export interface RequestAvailabilityRow {
  status:string;statusSource:'direct'|'roadmap';publicEta:string|null;internalStatusId:string|null;internalStatusName:string|null
  boardId:string;boardSlug:string;categoryId:string|null
  id: string; slug: string; notScreened: number; moderationAvailability: ModerationAvailability
  canPublish: number; canReverseDecline: number; canMerge: number; canUnmerge: number
  canEditPublished: number; publicTitle: string | null; publicDescription: string | null
}

export const requestAvailabilitySql = `SELECT r.id,r.slug,r.not_screened AS notScreened,r.board_id AS boardId,b.slug AS boardSlug,r.category_id AS categoryId,${requestStatusExpression} AS status,${requestStatusSourceExpression} AS statusSource,r.public_eta AS publicEta,
    (${publicRequestPredicate}) AS canEditPublished,r.public_title AS publicTitle,r.public_description AS publicDescription,
    r.internal_status_id AS internalStatusId,(SELECT name FROM request_internal_statuses WHERE id=r.internal_status_id) AS internalStatusName,
    ${moderationAvailabilitySql('r')} AS moderationAvailability,
    (b.visibility='public' AND r.moderation_state='approved' AND r.published_at IS NOT NULL
      AND r.withdrawn_at IS NULL AND r.merged_into_request_id IS NULL) AS canPublish,
    (r.public_state='declined' AND EXISTS(SELECT 1 FROM request_status_updates u WHERE u.id=(
      SELECT id FROM request_status_updates WHERE request_id=r.id AND public_status='declined'
      AND previous_public_state!='declined' ORDER BY published_at DESC,id DESC LIMIT 1)
      AND u.previous_public_state IS NOT NULL)) AS canReverseDecline,
    (r.merged_into_request_id IS NULL) AS canMerge,
    EXISTS(SELECT 1 FROM request_merges m WHERE m.source_request_id=r.id AND m.unmerged_at IS NULL) AS canUnmerge
    ${publishedEditFrom}`

export function requestActions(row: RequestAvailabilityRow): RequestActions {
  return {
    moderation: row.moderationAvailability === 'current', publish: Boolean(row.canPublish),
    reverseDecline: Boolean(row.canReverseDecline), merge: Boolean(row.canMerge), unmerge: Boolean(row.canUnmerge),
  }
}
