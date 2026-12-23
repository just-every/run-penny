import { operatorAgentRecords } from '../agent-door/custody'
import { NativeError, digest } from '../auth/native-tokens'
import { savedAddresses } from '../imports/erasure-people'
import { stopAddress } from '../notifications/company-stops'
import { erasedAddresses, stopKey } from '../notifications/stops'
import { applyStart, audit, canonical, finish, hash, readErasureJournal, reserve, rowKey, schema, state, ERASURE_LIMITS, type Row } from './archive'
import { dataBatch, assertDataAuthority, type DataAuthority } from './authority'
import type { BlockedCopy } from './erasure-redaction'

/** An address Penny knows only because its owner said stop. There is no person
 * record to erase: the entries lose the address and keep their one-way mark, so
 * the stop still holds. The root is the mark, so nothing written about the
 * erasure repeats the address. */
export const STOP_ROOT = 'mail_stops'
export type StopErasurePlan = { table: typeof STOP_ROOT; id: string; planHash: string; counts: Record<string, number>; files: string[]; blockedCopies: BlockedCopy[] }
export type StopErasurePayload = { table: typeof STOP_ROOT; id: string; planHash: string }
const fail = (code: string, status: 400 | 409 | 413 = 409): never => { throw new NativeError(code, status) }

// Every audit row that names exactly this address: the stops themselves and what was recorded about passing them on.
const named = `instr(lower(COALESCE(details_json,'')),'"'||?1||'"')>0`
// Unused sign-in links of the address go with it. Every other record is searched for the address.
const signIn = [['native_magic_links', 'email'], ['local_auth_outbox', 'recipient']] as const
/** The address by itself, not the end or the start of a longer one. */
const holds = (value: unknown, email: string) => {
  const text = String(value ?? '').toLowerCase()
  for (let at = text.indexOf(email); at >= 0; at = text.indexOf(email, at + 1)) if (!/[\p{L}\p{N}._%+-]/u.test(text[at - 1] ?? ' ') && !/^[\p{L}\p{N}-]|^\.[\p{L}\p{N}]/u.test(text.slice(at + email.length))) return true
  return false
}

/** The newest addresses that only a stop knows, for the owner's list. */
export async function stoppedAddresses(db: D1Database): Promise<{ id: string; label: string }[]> {
  return (await db.prepare(`SELECT entity_id AS id,json_extract(details_json,'$.email') AS label FROM audit_entries WHERE entity_type='mail_stop' AND details_json IS NOT NULL
    AND NOT EXISTS(SELECT 1 FROM requester_addresses WHERE email=json_extract(details_json,'$.email')) GROUP BY entity_id ORDER BY MAX(rowid) DESC LIMIT 100`).all<{ id: string; label: string }>()).results
}
async function subject(db: D1Database, id: string): Promise<{ key: string; email: string }> {
  const address = stopAddress(id), key = address ? await stopKey(address) : id
  const email = await db.prepare("SELECT json_extract(details_json,'$.email') AS email FROM audit_entries WHERE entity_type='mail_stop' AND entity_id=? AND details_json IS NOT NULL LIMIT 1").bind(key).first<string>('email')
  if (!email) return fail('entity_not_found', 400)
  const imported = (await db.prepare("SELECT DISTINCT target_id FROM feedback_import_records WHERE target_kind='users'").all<{ target_id: string }>()).results.map(row => row.target_id)
  const known = await db.prepare('SELECT 1 FROM requester_addresses WHERE lower(email)=?').bind(email).first()
  if (known || imported.length && [...(await savedAddresses(db, imported)).values()].flat().includes(email)) fail('erasure_known_person')
  return { key, email }
}
/** Penny does not guess whether another record holding the address is the person's data or a business record. */
async function copies(db: D1Database, email: string): Promise<BlockedCopy[]> {
  const blocked: BlockedCopy[] = []
  for (const table of (await schema(db)).filter(table => !signIn.some(([name]) => name === table.name))) {
    const names = table.columns.map(column => column.name)
    const rows = (await db.prepare(`SELECT * FROM "${table.name}" WHERE (${names.map(name => `instr(lower(CAST("${name}" AS TEXT)),?1)>0`).join(' OR ')})${table.name === 'audit_entries' ? ` AND NOT ${named}` : ''}`).bind(email).all<Row>()).results
    for (const row of rows) {
      const columns = names.filter(name => holds(row[name], email))
      if (columns.length) blocked.push({ table: table.name, key: rowKey(table, row), columns })
    }
  }
  return blocked
}
export async function planStopErasure(db: D1Database, id: string): Promise<StopErasurePlan> {
  const { key, email } = await subject(db, id), current = (await state(db))!
  const queries = [db.prepare(`SELECT id FROM audit_entries WHERE ${named} ORDER BY id`).bind(email), ...signIn.map(([table, column]) => db.prepare(`SELECT id FROM ${table} WHERE lower(${column})=? ORDER BY id`).bind(email))]
  const rows = (await db.batch<{ id: string }>(queries)).map(result => result.results.map(row => row.id)), tables = ['audit_anonymized', ...signIn.map(([table]) => table)]
  const counts = Object.fromEntries(tables.flatMap((table, index) => rows[index].length ? [[table, rows[index].length]] : [])), blockedCopies = await copies(db, email)
  return { table: STOP_ROOT, id: key, planHash: await hash({ origin: current.origin, epoch: current.epoch, table: STOP_ROOT, id: key, rows, blockedCopies }), counts, files: [], blockedCopies }
}
async function reviewed(db: D1Database, id: string, planHash: string): Promise<void> {
  const plan = await planStopErasure(db, id)
  if (plan.planHash !== planHash) fail('erasure_plan_changed')
  if (plan.blockedCopies.length) fail('erasure_ambiguous_copies')
}
export async function startStopErasure(db: D1Database, id: string, planHash: string, authority?: DataAuthority): Promise<string> {
  const { key } = await subject(db, id)
  await reviewed(db, key, planHash)
  await assertDataAuthority(db, authority)
  return reserve(db, 'erase', { table: STOP_ROOT, id: key, planHash } satisfies StopErasurePayload, authority)
}
/** One transaction inside the lock; agent records that name the address follow. */
export async function applyStopErasure(db: D1Database, operation: string, { id, planHash }: StopErasurePayload, authority?: DataAuthority, secret?: string): Promise<void> {
  try {
    const { key, email } = await subject(db, id)
    await reviewed(db, key, planHash)
    const agents = await operatorAgentRecords(db, [email], secret), current = (await state(db))!, epoch = current.epoch + 1, now = new Date().toISOString()
    if ((await readErasureJournal(db)).tombstones.length + 2 > ERASURE_LIMITS.rows) fail('journal_limit', 413)
    const outbox = await db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='rer_mail_development_outbox'").first()
    await dataBatch(db, [...applyStart(db, operation),
      // A stop keeps its mark in its own ID, which is what holds the letters.
      db.prepare(`UPDATE audit_entries SET details_json=NULL,entity_id=CASE WHEN entity_type='mail_stop' THEN ?2 ELSE entity_id END,updated_at=?3 WHERE ${named}`).bind(email, `erased:${crypto.randomUUID()}`, now),
      ...signIn.map(([table, column]) => db.prepare(`DELETE FROM ${table} WHERE lower(${column})=?`).bind(email)),
      db.prepare('DELETE FROM native_rate_limits WHERE subject_hash=?').bind(await digest(email)),
      ...(outbox ? [db.prepare('DELETE FROM rer_mail_development_outbox WHERE instr(lower(message),?)>0').bind(email)] : []),
      ...await erasedAddresses(db, epoch, [email]),
      // The journal advances also when the address was erased before, so an older backup is refused.
      db.prepare('INSERT INTO data_tombstones(epoch,table_name,key_hash) VALUES(?,?,?)').bind(epoch, 'audit_entries', await hash([current.origin, 'audit_entries', 'stop', key, epoch])),
      audit(db, 'data.erased', operation, authority, JSON.stringify({ phase: 'stop_address_erased', targetType: STOP_ROOT, targetReference: await hash([current.origin, STOP_ROOT, key]) })),
      db.prepare("UPDATE data_state SET epoch=?,phase='locked' WHERE singleton=1 AND lock_id=?").bind(epoch, operation),
      db.prepare("UPDATE data_operations SET status='pending_r2',payload_json=?,updated_at=? WHERE id=?").bind(canonical({ keys: [], ...(agents ? { agents } : {}) }), now, operation),
    ], authority)
  } catch (error) {
    if (await db.prepare('SELECT status FROM data_operations WHERE id=?').bind(operation).first<string>('status') === 'pending_r2') return
    // A superseded runner leaves the operation to the runner that took it over.
    if (!(error instanceof NativeError && error.code === 'data_runner_superseded')) await finish(db, operation, 'aborted')
    throw error
  }
}
