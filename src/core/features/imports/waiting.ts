import { stoppedImports } from './stopped-people'

/** People the old product knew were waiting on a request. An import grants no
 * email permission, so Penny never writes to them; the company still has to. */
export const waitingPage = 100
const emailedLimit = 500

export const joined = 'joined AS (SELECT origin_id FROM request_canonical_roots WHERE canonical_id=(SELECT canonical_id FROM request_canonical_roots WHERE origin_id=?1))'
export const updates = `updates AS (SELECT id,public_status AS status,published_at AS publishedAt FROM request_status_updates WHERE request_id IN (SELECT origin_id FROM joined)
  UNION ALL SELECT h.id,v.public_status,v.published_at FROM roadmap_update_histories h JOIN roadmap_update_versions v ON v.id=h.version_id WHERE h.request_id IN (SELECT origin_id FROM joined))`
/** Any update that announced the same status counts, so nobody hears it twice after a merge. */
export const reportedNotes = `WITH ${joined},${updates} SELECT n.body,n.created_at AS at FROM request_notes n WHERE n.request_id IN (SELECT origin_id FROM joined)
  AND EXISTS(SELECT 1 FROM updates u WHERE u.status=(SELECT status FROM updates ORDER BY publishedAt DESC,id DESC LIMIT 1) AND instr(n.body,u.id)>0) ORDER BY n.created_at,n.id LIMIT 50`
// Someone who has since signed in here is reached by Penny's own email rules:
// their imported identity is retired, or an intent already names them.
const people = `people AS (SELECT person.id,person.display_name AS name,source.namespace,source.source_id AS sourceId,MIN(asked.at) AS since,MAX(asked.voted) AS voted
  FROM (SELECT requester_id,created_at AS at,1 AS voted FROM request_vote_contributions WHERE request_id IN (SELECT origin_id FROM joined)
    UNION ALL SELECT author_requester_id,created_at,0 FROM requests WHERE id IN (SELECT origin_id FROM joined) AND author_requester_id IS NOT NULL) asked
  JOIN requesters person ON person.id=asked.requester_id AND person.blocked_at IS NULL
  JOIN feedback_import_records source ON source.target_kind='users' AND source.target_id=person.id
  WHERE NOT EXISTS(SELECT 1 FROM requester_identity_merges m WHERE m.source_requester_id=person.id)
    AND NOT EXISTS(SELECT 1 FROM notification_intents i WHERE i.requester_id=person.id AND i.event_id IN (SELECT id FROM updates))
  GROUP BY person.id)`

export async function importedWaitingCount(db: D1Database, requestId: string): Promise<number> {
  return (await db.prepare(`WITH ${joined},${updates},${people} SELECT COUNT(*) AS n FROM people`).bind(requestId).first<number>('n')) ?? 0
}

export async function importedWaiting(db: D1Database, requestId: string, page: number) {
  const [total, latest, rows, notes, emailed] = await db.batch<Record<string, string | number | null>>([
    db.prepare(`WITH ${joined},${updates},${people} SELECT COUNT(*) AS n FROM people`).bind(requestId),
    db.prepare(`WITH ${joined},${updates} SELECT id AS updateId,status,publishedAt FROM updates ORDER BY publishedAt DESC,id DESC LIMIT 1`).bind(requestId),
    db.prepare(`WITH ${joined},${updates},${people} SELECT id,name,namespace,sourceId,since,voted FROM people ORDER BY since,id LIMIT ${waitingPage} OFFSET ?2`).bind(requestId, (page - 1) * waitingPage),
    db.prepare(reportedNotes).bind(requestId),
    // The same person may have signed in here since. Only an address can tell, and an import holds none.
    db.prepare(`WITH ${joined},${updates} SELECT DISTINCT person.display_name AS name,address.email FROM notification_intents i JOIN updates u ON u.id=i.event_id AND u.status=(SELECT status FROM updates ORDER BY publishedAt DESC,id DESC LIMIT 1)
      JOIN requesters person ON person.id=i.requester_id JOIN requester_addresses address ON address.id=i.address_id ORDER BY address.email LIMIT ${emailedLimit + 1}`).bind(requestId),
  ])
  const count = Number(total.results[0].n), latestUpdate = latest.results[0] ?? null
  const stopped = await stoppedImports(db, rows.results.map(row => String(row.id)))
  return {
    latestUpdate, total: count, page, nextPage: page * waitingPage < count ? page + 1 : null,
    people: rows.results.map(({ id, name, namespace, sourceId, since, voted }) => ({ name, source: { namespace, userId: sourceId }, since, asked: voted ? 'voter' : 'author', ...(stopped.has(String(id)) ? { stopped: stopped.get(String(id)) } : {}) })),
    reported: notes.results,
    emailedByPenny: emailed.results.slice(0, emailedLimit), ...(emailed.results.length > emailedLimit ? { emailedTruncated: true } : {}),
    handoff: !count ? 'No imported customer is waiting here. Read penny.requests.deliveries for the people Penny emails.'
      : !latestUpdate ? 'Nothing has been published on this request since the import. Penny does not know what the old product already told these people, so send nothing about its current status.'
      : notes.results.length ? 'A note already reports this update. Read reported and tell only the people it leaves out.'
      : `Penny has not emailed these people. Find each address by userId in the saved users file. Leave out everyone with stopped, every address in emailedByPenny, anyone who unsubscribed there or whom penny.stops.read lists, and whom the company may not contact. Send from the company's own tool, then call penny.notes.add with the updateId ${latestUpdate.updateId}, who was told and where.`,
  }
}

/** Which source record a request came from; null for a native request. */
export async function importedOrigin(db: D1Database, requestId: string) {
  return db.prepare("SELECT namespace,source_id AS sourceId FROM feedback_import_records WHERE target_kind='posts' AND target_id=?").bind(requestId).first<{ namespace: string; sourceId: string }>()
}
