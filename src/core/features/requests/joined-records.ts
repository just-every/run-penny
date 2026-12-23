/** Two records of one person can be joined (identity-join.ts). The feedback of the record that ends then counts for the
 * person who stays, but nobody proved that both sign-ins are theirs. So every record that moved carries a mark, and a
 * sign-in neither shows nor changes a marked one. A mark names no address and needs no erasure of its own: the vote and
 * follow marks name the person in their details, which erasing that person clears. */
export const joinedRecord = 'requester_joined'
export const joinedAction = (kind: 'vote' | 'follow') => `requester_joined_${kind}`

/** A post, comment, edit or address that did not come with a joined record. */
export const ownRecord = (id: string) => `NOT EXISTS(SELECT 1 FROM audit_entries joined WHERE joined.entity_type='${joinedRecord}' AND joined.entity_id=${id})`

/** When the record that this post, comment, edit or address came with was joined, or NULL. Two that name the same moment came with the same record. */
export const joinedAt = (id: string) => `(SELECT MIN(joined.occurred_at) FROM audit_entries joined WHERE joined.entity_type='${joinedRecord}' AND joined.entity_id=${id})`

/** A vote or follow that did not come with a joined record, or that the person has given here again since. */
export const ownAction = (kind: 'vote' | 'follow', row: string) => `NOT EXISTS(SELECT 1 FROM audit_entries joined WHERE joined.entity_type='${joinedAction(kind)}'
  AND joined.entity_id=${row}.request_id AND json_extract(joined.details_json,'$.requesterId')=${row}.requester_id AND joined.occurred_at>=${row}.updated_at)`

const mark = (type: string, id: string, details: string) => `INSERT INTO audit_entries(id,actor_type,actor_id,action,entity_type,entity_id,details_json,occurred_at,created_at,updated_at)
  SELECT lower(hex(randomblob(16))),'operator',?1,'requester.record_joined','${type}',${id},${details},?2,?2,?2`

/** Marks every row of `table` that belongs to the person bound as ?3. */
export const markRecords = (table: string, owner = 'requester_id') => `${mark(joinedRecord, 'id', 'NULL')} FROM ${table} WHERE ${owner}=?3`

/** Marks the votes or follows of ?3 that ?4 does not have yet. */
export const markActions = (kind: 'vote' | 'follow') => `${mark(joinedAction(kind), 'own.request_id', "json_object('requesterId',?4)")} FROM request_${kind}_contributions own
  WHERE own.requester_id=?3 AND NOT EXISTS(SELECT 1 FROM request_${kind}_contributions kept WHERE kept.request_id=own.request_id AND kept.requester_id=?4)`

/** The mark for a vote, post, first version or comment that a later import adds to a person others were joined into. */
export function markImported(table: string, row: Record<string, unknown>, person: string, operatorId: string): { sql: string; params: string[] }[] {
  const vote = table === 'request_vote_contributions', now = new Date().toISOString()
  if (!vote && !['requests', 'request_content_submissions', 'request_comments'].includes(table)) return []
  return [{ sql: `INSERT INTO audit_entries(id,actor_type,actor_id,action,entity_type,entity_id,details_json,occurred_at,created_at,updated_at)
    VALUES(lower(hex(randomblob(16))),'operator',?,'requester.record_joined',?,?,NULLIF(?,''),?,?,?)`,
  params: [operatorId, vote ? joinedAction('vote') : joinedRecord, String(vote ? row.request_id : row.id), vote ? JSON.stringify({ requesterId: person }) : '', now, now, now] }]
}

/** Why nobody signs in with this address (bound as ?), or NULL. */
export const closedAddress = `SELECT CASE WHEN closed.blocked_at IS NOT NULL THEN 'requester_blocked' WHEN NOT (${ownRecord('held.id')}) THEN 'requester_joined' END AS code
  FROM requesters closed JOIN requester_addresses held ON held.requester_id=closed.id WHERE held.email=?`
