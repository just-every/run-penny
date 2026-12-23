import type { Json, SourceRecord, TargetEffect } from '../../../../base/modules/import-kit/src/types'
import type { NativeImportValue } from './types'

/** A saved file names people as the old service knew them. When two of its records were joined here into one person,
 * what a later file adds belongs to the person who stayed, and a vote or company they already have is not added twice.
 * What came before the join keeps the rows it was applied with, so the same file is still recognised as unchanged. */
export interface JoinedPeople {
  /** Everybody another record was joined into. */
  survivors: ReadonlySet<string>
  /** Rows as if only the first `steps` joins of each person had happened. */
  redirect: (effects: TargetEffect[], steps?: number) => TargetEffect[]
  longest: number
}
const people = new Set(['requester_id', 'author_requester_id'])
const rowsOf = (effect: TargetEffect) => (effect.value as unknown as NativeImportValue).rows

export async function joinedPeople(db: D1Database): Promise<JoinedPeople | null> {
  const { results } = await db.prepare('SELECT source_requester_id AS id,target_requester_id AS next FROM requester_identity_merges').all<{ id: string; next: string }>()
  if (!results.length) return null
  const next = new Map(results.map(row => [row.id, row.next])), survivors = new Set(results.map(row => row.next))
  const follow = (id: Json, steps: number): Json => typeof id === 'string' && steps > 0 && next.has(id) ? follow(next.get(id)!, steps - 1) : id
  let longest = 0
  for (let ids = [...next.keys()]; ids.length; longest++) ids = ids.flatMap(id => next.has(next.get(id)!) ? [next.get(id)!] : [])
  return { survivors, longest, redirect: (effects, steps = longest) => effects.map(effect => ({ ...effect, value: { ...effect.value as object, rows: rowsOf(effect).map(row =>
    // How a merge in the old service moved votes is its own history and stays as it was.
    row.table === 'request_merge_vote_transfers' ? row : { ...row, values: Object.fromEntries(Object.entries(row.values).map(([column, value]) => [column, people.has(column) ? follow(value, steps) : value])) }) } as unknown as Json })) }
}

const single = { votes: 'request_vote_contributions', memberships: 'requester_account_links' } as const
/** Votes and companies of this file that a joined person already has, here or through an earlier record of the file. */
export async function repeatedByJoin(db: D1Database, joined: JoinedPeople, fresh: SourceRecord[], map: (record: SourceRecord) => TargetEffect[]): Promise<Set<string>> {
  const ids = JSON.stringify([...joined.survivors]), repeated = new Set<string>()
  for (const [kind, table] of Object.entries(single)) {
    const other = kind === 'votes' ? 'request_id' : 'account_id'
    const { results } = await db.prepare(`SELECT requester_id AS person,${other} AS other FROM ${table} WHERE requester_id IN (SELECT value FROM json_each(?))`).bind(ids).all<{ person: string; other: string }>()
    const taken = new Set(results.map(row => row.person + '\0' + row.other))
    for (const record of fresh) {
      if (record.kind !== kind) continue
      const row = joined.redirect(map(record)).flatMap(rowsOf).find(item => item.table === table)
      if (!row || !joined.survivors.has(String(row.values.requester_id))) continue
      const pair = row.values.requester_id + '\0' + row.values[other]
      if (taken.has(pair)) repeated.add(record.kind + '\0' + record.sourceId)
      taken.add(pair)
    }
  }
  return repeated
}
