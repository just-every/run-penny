import { agentErasureStatements, checkAgentArtifacts, operatorPolicyRefs, type AgentArtifactMap } from '../../../../base/modules/agent-door/index.ts'
import { NativeError } from '../auth/native-tokens'

/** What erasing a person does to the agent door's records. A record that names
 * the person keeps which agent acted, when, with which tool and how it ended,
 * and loses everything else. The records are found once, inside the data lock,
 * by the person's IDs, name, address and words. Only record IDs are kept for
 * the steps that follow. */
type Row = Record<string, string | number | null>
type Selected = Record<string, Row[]>
export type AgentRecords = { at: string; decisions: string[]; events: string[] }

const inDecisions = (column: string) => `${column} IN (SELECT value FROM json_each(?))`
const byDecision = (column: string) => ({ sql: inDecisions(column), params: ['decisions'] })
const agentArtifacts: AgentArtifactMap = { artifacts: [
  { table: 'agent_door_audit', columns: ['sequence', 'id', 'at', 'agent', 'classes', 'row', 'evidence'], match: byDecision('id') },
  { table: 'agent_door_calls', columns: ['agent', 'key', 'digest', 'decision_id', 'created_at', 'state', 'outcome', 'expires_at'], match: byDecision('decision_id') },
  { table: 'agent_door_usage', columns: ['decision_id', 'at', 'seed', 'specialist', 'agent', 'classes'], match: byDecision('decision_id') },
  { table: 'agent_door_approvals', columns: ['id', 'state', 'saved', 'approvals', 'result', 'version'], match: byDecision("json_extract(saved,'$.decision_id')") },
  { table: 'agent_door_reviews', columns: ['id', 'state', 'saved', 'marked_by', 'marked_at', 'version'], match: byDecision("json_extract(saved,'$.decision_id')") },
  { table: 'agent_door_events', columns: ['sequence', 'id', 'uri', 'event'], match: { sql: `${inDecisions('id')} OR ${inDecisions("json_extract(event,'$.decision_id')")}`, params: ['events', 'decisions'] } },
  { table: 'agent_door_agents', columns: ['id', 'name', 'specialist', 'sponsor', 'sponsor_name', 'revoked', 'window', 'requests', 'tombstone'], match: { sql: 'sponsor=?', params: ['sponsor'] } },
  { table: 'agent_door_state', columns: ['id', 'envelope', 'local_document', 'local_revision', 'local_paused', 'decision_lock', 'decision_until'], retire: { refs: 'policyRefs' } },
  { table: 'agent_door_installer_grants', columns: ['id', 'token_hash', 'request_jti', 'kid', 'agent', 'agent_name', 'job', 'scopes', 'sponsor', 'issued_at', 'expires_at', 'revoked_at', 'revoked_by', 'revoked_person'], unrelated: 'Keys of the owner’s own agents. No customer has one, and an erased operator’s keys are deleted below.' },
  { table: 'agent_door_access_revocations', columns: ['issuer', 'origin', 'business', 'installation_id', 'token_id', 'token_exp'], unrelated: 'A withdrawn token and its installation only.' },
  { table: 'agent_door_standing_approvals', columns: ['id', 'business', 'installation', 'owner', 'native_owner', 'surface', 'rule', 'classes', 'granted_at', 'granted_by_approval', 'revoked_at', 'revoked_by'], unrelated: 'The owner’s lasting answers, such as imports turned off. They name no customer.' },
  { table: 'agent_door_relay', columns: ['sequence', 'decision_id', 'business'], unrelated: 'Opaque decision and Business IDs only.' },
  { table: 'agent_door_replay_aliases', columns: ['agent', 'alias', 'call_id', 'tombstone'], unrelated: 'Keyed hashes and erasure markers only.' },
  { table: 'agent_door_retired_refs', columns: ['digest', 'marker'], unrelated: 'Hashes and erasure markers only.' },
] }

/** A term is found only between non-word characters. `loose` ignores case. */
type Term = { text: string; loose: boolean }
type Terms = { index: Map<string, Term[]>; bare: Term[]; whole: Set<string> }
const names = ['display_name', 'name', 'approved_author_name', 'public_author_display_name', 'named_speaker', 'admitted_sender', 'original_filename']
const addresses = ['email', 'recipient']
const words = ['title', 'public_title', 'description', 'public_description', 'wording', 'body', 'proposed_solution', 'impact_statement', 'question', 'summary', 'note', 'problem']
// Penny and its agents write these where no name is known.
const placeholders = new Set(['Requester', 'Anonymous', 'Customer', 'Unknown'])
const tokens = (text: string) => text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []

function termIndex(loose: string[], exact: string[] = [], whole: string[] = []): Terms {
  const terms: Terms = { index: new Map(), bare: [], whole: new Set(whole) }
  for (const term of [...new Set(loose.map(text => text.toLowerCase()))].map(text => ({ text, loose: true })).concat([...new Set(exact)].map(text => ({ text, loose: false })))) {
    // Looked up by its longest word, so a record is read once however many terms there are.
    const key = tokens(term.text).sort((a, b) => b.length - a.length)[0]
    if (key === undefined) terms.bare.push(term)
    else terms.index.set(key, [...terms.index.get(key) ?? [], term])
  }
  return terms
}
/** The IDs, names, addresses and words of the records an erasure removes. */
function customerTerms(selected: Selected, literals: string[]): Terms {
  const rows = Object.values(selected).flat()
  const values = (columns: string[]) => rows.flatMap(row => columns.map(column => row[column])).filter((value): value is string => typeof value === 'string' && value.trim().length > 1)
  // Penny's own list of the person's words adds what they wrote on a request that stays.
  // It also lists source labels and reasons, which are the team's wording.
  const other = new Set(rows.flatMap(row => Object.entries(row).filter(([column]) => !words.includes(column)).map(([, value]) => value)))
  // One word alone is a word like any other. It cannot be told apart from another record's.
  const phrases = [...values(words), ...literals.filter(text => !other.has(text))].filter(text => /\S\s+\S/.test(text))
  // An address stands for the person by itself, also one only a saved import knew.
  return termIndex([...values(['id', ...addresses]), ...literals.filter(text => /^\S+@\S+$/.test(text) && !other.has(text)), ...(selected.requests ?? []).map(row => String(row.slug))],
    [...values(names).filter(name => !placeholders.has(name)), ...phrases.filter(text => text.length >= 8)], phrases)
}

const wordy = /[\p{L}\p{N}]/u
function holds(text: string, terms: Terms): boolean {
  if (terms.whole.has(text)) return true
  const lower = text.toLowerCase()
  const found = ({ text: term, loose }: Term) => {
    const source = loose ? lower : text
    for (let at = source.indexOf(term); at >= 0; at = source.indexOf(term, at + 1)) if (!wordy.test(source[at - 1] ?? ' ') && !wordy.test(source[at + term.length] ?? ' ')) return true
    return false
  }
  return terms.bare.some(found) || tokens(text).some(token => terms.index.get(token)?.some(found))
}
function mentions(value: unknown, terms: Terms): boolean {
  // Company policy names people as person:ID. Those references are retired by themselves.
  if (typeof value === 'string') return !/^(?:person|role):/.test(value) && holds(value, terms)
  if (Array.isArray(value)) return value.some(item => mentions(item, terms))
  return value !== null && typeof value === 'object' && Object.entries(value).some(([key, item]) => holds(key, terms) || mentions(item, terms))
}
/** Fields that say who acted or approved. A customer who shares a colleague's
 * name must not take the colleague's records with them. */
const actors: Record<string, string[]> = {
  row: ['agent', 'sponsor', 'label', 'approval', 'review', 'scopes', 'rules'], evidence: ['document', 'usage', 'rules'], outcome: ['receipt'], result: ['receipt'],
  saved: ['principal', 'evidence', 'approvers'], event: ['actor'],
}
type Saved = { decision_id?: string | null; replay_of?: string | null; tombstone?: unknown }
const parsed = (row: Row, column: string) => (typeof row[column] === 'string' ? JSON.parse(row[column]) : null) as (Saved & Record<string, unknown>) | null

const pageRows = 200
async function eachRow(db: D1Database, table: string, visit: (row: Row) => void) {
  for (let after = -1;;) {
    const { results } = await db.prepare(`SELECT rowid AS _rowid,* FROM ${table} WHERE rowid>? ORDER BY rowid LIMIT ${pageRows}`).bind(after).all<Row>()
    results.forEach(visit)
    if (results.length < pageRows) return
    after = Number(results[results.length - 1]._rowid)
  }
}
/** The data lock refuses new agent calls. One admitted just before it may still be writing its record. */
async function settled(db: D1Database) {
  for (let attempt = 0; attempt < 10; attempt++) {
    const running = await db.prepare("SELECT 1 FROM (SELECT at,row FROM agent_door_audit ORDER BY sequence DESC LIMIT 200) WHERE at>? AND json_extract(row,'$.outcome')='running' LIMIT 1")
      .bind(new Date(Date.now() - 60_000).toISOString()).first()
    if (!running) return
    await new Promise(resolve => setTimeout(resolve, 500))
  }
  throw new NativeError('agent_call_in_progress', 409)
}
/** Every decision and event that mentions one of the terms, with all records of the same decision. */
async function findRecords(db: D1Database, terms: Terms, withActors: boolean): Promise<AgentRecords> {
  await settled(db)
  const hit = new Set<string>(), events: string[] = [], links: string[][] = []
  const check = (row: Row, ...columns: string[]) => columns.some(column => Object.entries(parsed(row, column) ?? {}).some(([key, value]) => (withActors || !actors[column].includes(key)) && mentions(value, terms)))
  await eachRow(db, 'agent_door_audit', row => {
    const { decision_id, replay_of, tombstone } = parsed(row, 'row')!
    if (tombstone) return
    links.push([String(row.id), decision_id, replay_of].filter((id): id is string => typeof id === 'string'))
    if (check(row, 'row', 'evidence')) hit.add(String(row.id))
  })
  await eachRow(db, 'agent_door_calls', row => { if (holds(String(row.key), terms) || check(row, 'outcome')) hit.add(String(row.decision_id)) })
  await eachRow(db, 'agent_door_approvals', row => { if (check(row, 'saved', 'result') || withActors && holds(String(row.approvals), terms)) hit.add(String(parsed(row, 'saved')!.decision_id)) })
  await eachRow(db, 'agent_door_reviews', row => { if (check(row, 'saved') || withActors && holds(String(row.marked_by), terms)) hit.add(String(parsed(row, 'saved')!.decision_id)) })
  await eachRow(db, 'agent_door_events', row => {
    if (!check(row, 'event')) return
    const decision = parsed(row, 'event')!.decision_id
    if (typeof decision === 'string') hit.add(decision)
    else events.push(String(row.id))
  })
  // An approval, its execution and a replay are separate records of one decision.
  for (let size = -1; size !== hit.size;) {
    size = hit.size
    for (const ids of links) if (ids.some(id => hit.has(id))) for (const id of ids) hit.add(id)
  }
  return { at: new Date().toISOString(), decisions: [...hit], events }
}
const usable = (secret: string | undefined): secret is string => (secret?.length ?? 0) >= 32
/** Refuses before anything is erased when these records could not be finished afterwards. */
async function admitted(db: D1Database, found: AgentRecords, secret: string | undefined): Promise<AgentRecords | undefined> {
  if (!found.decisions.length && !found.events.length) return undefined
  if (!usable(secret)) throw new NativeError('agent_records_secret_required', 409)
  await checkAgentArtifacts(db, agentArtifacts)
  return found
}
export async function customerAgentRecords(db: D1Database, plan: { selected: Selected; literals: string[] }, secret: string | undefined) {
  return admitted(db, await findRecords(db, customerTerms(plan.selected, plan.literals), false), secret)
}
export async function operatorAgentRecords(db: D1Database, subject: string[], secret: string | undefined) {
  return admitted(db, await findRecords(db, termIndex(subject), true), secret)
}

const chunk = 50
/** The next records without the person's details, and what is left after them. */
export async function nextAgentRecords(db: D1Database, erasure: string, { at, decisions, events }: AgentRecords, secret: string | undefined): Promise<{ statements: D1PreparedStatement[]; left: AgentRecords | undefined }> {
  if (!usable(secret)) throw new NativeError('agent_records_secret_required', 409)
  const rest = { at, decisions: decisions.slice(chunk), events: events.slice(chunk) }
  const statements = await agentErasureStatements({ db, map: agentArtifacts, secret, tombstone: { erasure_id: erasure, at }, checkpoint: async () => [],
    subject: { decisions: JSON.stringify(decisions.slice(0, chunk)), events: JSON.stringify(events.slice(0, chunk)), sponsor: null, policyRefs: '[]' } })
  return { statements, left: rest.decisions.length || rest.events.length ? rest : undefined }
}
/** An erased operator's agents lose their access and names, and company policy no longer names the person. */
export async function sponsorErasureStatements(db: D1Database, erasure: string, nativeId: string, at: string): Promise<D1PreparedStatement[]> {
  return [...await agentErasureStatements({ db, map: agentArtifacts, secret: '', tombstone: { erasure_id: erasure, at }, checkpoint: async () => [],
    subject: { decisions: '[]', events: '[]', sponsor: nativeId, policyRefs: JSON.stringify(await operatorPolicyRefs(db, nativeId)) } }),
    // The person chose these keys' names. The keys ended when the operator was removed.
    db.prepare('DELETE FROM agent_door_installer_grants WHERE sponsor=?').bind(nativeId)]
}
/** A retried call whose person was erased is answered without running again, and calls wait while an erasure runs. */
export const doorErasure = (db: D1Database, secret: string | undefined) => usable(secret) ? { erasure: { secret,
  fenced: async () => Boolean(await db.prepare("SELECT 1 FROM data_state s JOIN data_operations o ON o.id=s.lock_id WHERE s.singleton=1 AND o.kind='erase'").first()) } } : {}
