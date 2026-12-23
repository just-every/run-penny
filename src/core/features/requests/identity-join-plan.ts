import { MutationError } from '@/core/app/operator-mutations'
import { digest } from '../auth/native-tokens'
import { requesterEmailLabel } from '../auth/return-link-address'
import { savedAddresses } from '../imports/erasure-people'
import { heldPeople } from '../notifications/stops'
import { ownRecord } from './joined-records'

export interface JoinPerson { id: string; name: string; email: string | null; imported: { namespace: string; userId: string } | null; stopped: boolean }
export interface JoinMoves {
  posts: number; votes: number; sameVotes: number; comments: number; follows: number
  companies: number; excerpts: number; notes: number; fields: number; sameFields: number; letters: number; addresses: number
}
export interface JoinPlan {
  planHash: string; stays: JoinPerson; leaves: JoinPerson; moves: JoinMoves
  /** Open sign-ins of the record that ends. They stop and open nothing of the person who stays. */
  signInsEnding: number; canUndo: false
  /** The plan in plain words, for the owner's page and the approval of an agent's call. */
  words: string[]
}

/** 2 signs in here, 1 could, 0 has no address. The person who signs in is the one who stays. */
const signIn = (person: string) => `COALESCE((SELECT MAX(CASE WHEN a.verified_at IS NULL THEN 1 ELSE 2 END) FROM requester_addresses a WHERE a.requester_id=${person} AND ${ownRecord('a.id')}),0)`
/** An import that still runs goes on to write votes and posts for the records it began with. */
const importing = (person: string) => `EXISTS(SELECT 1 FROM feedback_import_records known JOIN ik_jobs job ON job.namespace=known.namespace AND job.destination='penny-feedback'
  WHERE known.target_kind='users' AND known.target_id=${person} AND job.state NOT IN ('completed','undone','rolled_back'))`

const people = `SELECT person.id,person.display_name AS name,person.blocked_at IS NOT NULL AS blocked,${signIn('person.id')} AS signIn,${importing('person.id')} AS importing,
  EXISTS(SELECT 1 FROM requester_identity_merges WHERE source_requester_id=person.id) AS joined,
  EXISTS(SELECT 1 FROM requester_notification_preferences WHERE requester_id=person.id AND muted_at IS NOT NULL) AS muted,
  (SELECT json_group_array(email) FROM requester_addresses WHERE requester_id=person.id) AS emails,
  (SELECT email FROM requester_addresses held WHERE requester_id=person.id ORDER BY ${ownRecord('held.id')} DESC,verified_at IS NULL,verified_at DESC,id LIMIT 1) AS email,
  (SELECT json_object('namespace',namespace,'userId',source_id) FROM feedback_import_records WHERE target_kind='users' AND target_id=person.id ORDER BY namespace,source_id LIMIT 1) AS imported
  FROM requesters person WHERE person.id IN (?1,?2)`
const count = (table: string, owner = 'requester_id') => `(SELECT COUNT(*) FROM ${table} WHERE ${owner}=?1)`
const sameField = 'EXISTS(SELECT 1 FROM custom_field_values kept WHERE kept.entity_id=?2 AND kept.definition_id=own.definition_id)'
/** A letter in the outbox that goes on to the person who stays. They get one about one release or one post, also when both records were waiting for it. */
export const movingLetter = (stays: string) => `delivery_state='queued' AND event_type!='weekly_digest'
  AND NOT EXISTS(SELECT 1 FROM notification_outbox kept WHERE kept.requester_id=${stays} AND kept.event_type=notification_outbox.event_type AND kept.subject_id=notification_outbox.subject_id)`
const moving: Record<keyof JoinMoves, string> = {
  posts: count('requests', 'author_requester_id'), votes: count('request_vote_contributions'),
  sameVotes: '(SELECT COUNT(*) FROM request_votes same WHERE same.requester_id=?1 AND EXISTS(SELECT 1 FROM request_votes kept WHERE kept.request_id=same.request_id AND kept.requester_id=?2))',
  comments: count('request_comments'), follows: count('request_follow_contributions'), companies: count('requester_account_links'),
  excerpts: count('evidence_items'), notes: '(SELECT COUNT(*) FROM request_notes WHERE instr(body,?1)>0)',
  fields: `(SELECT COUNT(*) FROM custom_field_values own WHERE own.entity_id=?1 AND NOT ${sameField})`,
  sameFields: `(SELECT COUNT(*) FROM custom_field_values own WHERE own.entity_id=?1 AND ${sameField})`,
  letters: `((SELECT COUNT(*) FROM notification_intents i LEFT JOIN notification_batches b ON b.id=i.batch_id WHERE i.requester_id=?1 AND COALESCE(b.state,'queued')='queued')
   +(SELECT COUNT(*) FROM notification_outbox WHERE requester_id=?1 AND ${movingLetter('?2')}))`,
  addresses: count('requester_addresses'),
}
const moves = `(SELECT json_object(${Object.entries(moving).map(([name, sql]) => `'${name}',${sql}`).join(',')}))`
/** ?1 the record that ends, ?2 the person who stays, ?4 what the owner read that moves. */
export const joinAdmission = `(SELECT COUNT(*) FROM requesters WHERE id IN (?1,?2) AND blocked_at IS NULL)=2 AND NOT ${importing('?1')} AND NOT ${importing('?2')}
  AND NOT EXISTS(SELECT 1 FROM requester_identity_merges WHERE source_requester_id IN (?1,?2)) AND ${signIn('?1')}<=${signIn('?2')} AND ${moves}=?4`
const sessions = "SELECT COUNT(*) AS n FROM native_requester_sessions WHERE requester_id=?1 AND revoked_at IS NULL AND expires_at>strftime('%Y-%m-%dT%H:%M:%fZ','now')"

interface Row { id: string; name: string; blocked: number; signIn: number; importing: number; joined: number; muted: number; emails: string; email: string | null; imported: string | null }

/** What joining two records of one person would move, for the owner to read before the yes. Nothing changes.
 * `personId` stays, unless only the other record is one a person signs in with. */
export async function planJoin(db: D1Database, personId: string, otherId: string): Promise<JoinPlan> {
  if (personId === otherId) throw new MutationError(409, 'Choose two different records.')
  const found = (await db.prepare(people).bind(personId, otherId).all<Row>()).results
  const person = found.find(row => row.id === personId), other = found.find(row => row.id === otherId)
  if (!person || !other) throw new MutationError(404, 'One of these records does not exist.')
  if (person.joined || other.joined) throw new MutationError(409, 'One of these records was already joined into another. Choose the person who stayed.')
  if (person.blocked || other.blocked) throw new MutationError(409, 'One of these people is blocked. Unblock them first, or leave the records apart.')
  if (person.importing || other.importing) throw new MutationError(409, 'An import that names one of these people is still running. Wait until it is finished, then join them.')
  const [stays, leaves] = other.signIn > person.signIn ? [other, person] : [person, other]
  const [counted, open] = await db.batch<Record<string, unknown>>([db.prepare(`SELECT ${moves} AS moves`).bind(leaves.id, stays.id), db.prepare(sessions).bind(leaves.id)])
  const saved = await savedAddresses(db, [stays.id, leaves.id])
  const shown = async (row: Row): Promise<JoinPerson> => ({ id: row.id, name: row.name, email: row.email && requesterEmailLabel(row.email),
    imported: row.imported ? JSON.parse(row.imported) as JoinPerson['imported'] : null,
    stopped: Boolean(row.muted) || (await heldPeople(db, [...JSON.parse(row.emails) as string[], ...saved.get(row.id) ?? []])).size > 0 })
  const plan = { stays: await shown(stays), leaves: await shown(leaves), moves: JSON.parse(String(counted.results[0].moves)) as JoinMoves, signInsEnding: Number(open.results[0].n), canUndo: false as const }
  const words = joinWords(plan, stays.signIn > 0, leaves.signIn > 0)
  return { planHash: await digest(JSON.stringify([plan, words])), ...plan, words }
}

const some = (n: number, one: string, many = one + 's') => n ? [`${n} ${n === 1 ? one : many}`] : []
const known = ({ name, email, imported }: JoinPerson) => name + (email ? ` (${email})` : imported ? ` (imported from ${imported.namespace}, ${imported.userId})` : '')
function joinWords({ stays, leaves, moves: m, signInsEnding }: Pick<JoinPlan, 'stays' | 'leaves' | 'moves' | 'signInsEnding'>, signsIn: boolean, couldSignIn: boolean): string[] {
  const moving = [...some(m.votes, 'vote'), ...some(m.posts, 'post'), ...some(m.comments, 'comment'), ...some(m.follows, 'followed request'), ...some(m.companies, 'company', 'companies'),
    ...some(m.excerpts, 'excerpt'), ...some(m.notes, 'note that names them', 'notes that name them'), ...some(m.fields, 'custom field'), ...some(m.letters, 'waiting letter'), ...some(m.addresses, 'address', 'addresses')]
  return [`${known(stays)} stays.`, `${known(leaves)} ends as a record of its own.`,
    moving.length ? `Moves: ${moving.join(', ')}.` : 'Nothing moves: the record that ends is empty.',
    ...(m.sameVotes ? [`Both voted for ${some(m.sameVotes, 'request')[0]}. The two votes then count once.`] : []),
    ...(m.sameFields ? [`Both have a value for ${some(m.sameFields, 'custom field')[0]}. The value of ${stays.name} stays.`] : []),
    ...(stays.stopped || leaves.stopped ? [`${stays.stopped && leaves.stopped ? 'Both' : stays.stopped ? stays.name : leaves.name} said stop, so Penny sends no letters to either address.`] : []),
    ...(couldSignIn ? [`Nobody signs in with the record that ends${signInsEnding ? `, and ${some(signInsEnding, 'open sign-in')[0]} of it ${signInsEnding === 1 ? 'ends' : 'end'}` : ''}.`] : []),
    ...(signsIn ? [`${stays.name} keeps their own sign-in and does not see the other record’s feedback as their own.`] : []),
    'This cannot be undone. Make a backup first if you are not sure.']
}
