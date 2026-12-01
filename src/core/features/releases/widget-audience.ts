import type { RequesterIdentity } from '../auth/requester'
import { requesterAdmission } from '../requests/write-admission'

export const publicReleaseAudience = 'r.widget_segment_id IS NULL'

export function widgetReleaseAudience(identity: RequesterIdentity | null) {
  if (!identity) return { sql: publicReleaseAudience, values: [] }
  const admission = requesterAdmission(identity)
  return {
    sql: `${admission.sql} AND (${publicReleaseAudience} OR EXISTS (
      SELECT 1 FROM penny_segments s
      JOIN accounts a ON a.internal_owner_id=s.internal_owner_id
      JOIN requester_account_links link ON link.account_id=a.id
      WHERE s.id=r.widget_segment_id AND link.requester_id=?
    ))`,
    values: [...admission.values, identity.requesterId],
  }
}
