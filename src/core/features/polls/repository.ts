import type { DatabaseConnection } from '@/core/platform/database'
import { createUlid } from '@/core/shared/ulid'
import { NativeError } from '../auth/native-tokens'
import { dataOperationInProgress } from '../data/operation-in-progress'
import { audit } from '../decisions/write-support'
import { currentReleasePredicate } from '../releases/public-read-repository'
import { publicRequestPredicate } from '../requests/publication-predicate'
import { RequestLifecycleError, type RequesterReference } from '../requests/lifecycle-types'
import { requesterWrite } from '../requests/write-admission'
import { requesterInSegment } from '../segments/repository'
import type { PollAnswer, PollInput, PollTarget } from './input'

const targets = {
 requests: {
  key: 'request_id',
  publicFrom: `requests r JOIN boards b ON b.id=r.board_id LEFT JOIN requesters author ON author.id=r.author_requester_id
   WHERE ${publicRequestPredicate}`,
 },
 releases: {
  key: 'release_id',
  publicFrom: `releases r JOIN release_versions rv ON rv.id=r.current_version_id WHERE ${currentReleasePredicate}`,
 },
} as const

type PollRow = { id: string; prompt: string; choices_json: string }
const publicPoll = (row: PollRow) => ({ id: row.id, prompt: row.prompt, choices: JSON.parse(row.choices_json) as string[] })
const publicTarget = (kind: PollTarget) => `SELECT r.id FROM ${targets[kind].publicFrom} AND r.slug=?`

export async function readPublicPoll(db: D1Database, kind: PollTarget, slug: string) {
 const row = await db.prepare(`SELECT p.id,p.prompt,p.choices_json FROM (${publicTarget(kind)}) target
  LEFT JOIN penny_polls p ON p.${targets[kind].key}=target.id AND p.closed_at IS NULL`).bind(slug).first<PollRow>()
 if (!row) throw new NativeError('not_found', 404)
 return row.id ? publicPoll(row) : null
}

async function targetId(db: D1Database, kind: PollTarget, slug: string) {
 const id = await db.prepare(`SELECT id FROM ${kind} WHERE slug=?`).bind(slug).first<string>('id')
 if (!id) throw new NativeError('not_found', 404)
 return id
}

export async function readPollResults(db: D1Database, kind: PollTarget, slug: string, segment: string | null) {
 const id = await targetId(db, kind, slug), target = targets[kind].key
 const rows = await db.prepare(`SELECT p.id,p.prompt,p.choices_json,p.closed_at,
  CAST(option.key AS INTEGER) AS choice,COUNT(a.requester_id) AS total
  FROM penny_polls p JOIN json_each(p.choices_json) option
  LEFT JOIN penny_poll_answers a ON a.poll_id=p.id AND a.choice=option.key
   AND (? IS NULL OR ${requesterInSegment('a.requester_id', '?')})
  WHERE p.${target}=? GROUP BY p.id,option.key ORDER BY p.created_at DESC,p.id DESC,option.key`)
  .bind(segment, segment, id).all<PollRow & { closed_at: string | null; choice: number; total: number }>()
 const results = new Map<string, ReturnType<typeof publicPoll> & { totals: number[]; closedAt: string | null }>()
 for (const row of rows.results) {
  const poll = results.get(row.id) ?? { ...publicPoll(row), totals: [], closedAt: row.closed_at }
  poll.totals[row.choice] = row.total
  results.set(row.id, poll)
 }
 return [...results.values()]
}

export async function createPoll(db: D1Database, kind: PollTarget, slug: string, input: PollInput, actor: string, now: string) {
 const id = createUlid(), destination = await targetId(db, kind, slug), target = targets[kind].key
 try {
  await db.batch([
   db.prepare(`INSERT INTO penny_polls(id,${target},prompt,choices_json,created_at) VALUES(?,?,?,?,?)`)
    .bind(id, destination, input.prompt, JSON.stringify(input.choices), now),
   audit(db, actor, 'poll', id, 'poll.opened', now),
  ])
 } catch (error) {
  if (String(error).includes(`UNIQUE constraint failed: penny_polls.${target}`)) throw new NativeError('poll_already_open', 409)
  throw error
 }
 return { id }
}

export async function closePoll(db: D1Database, kind: PollTarget, slug: string, id: string, actor: string, now: string) {
 const destination = await targetId(db, kind, slug), target = targets[kind].key
 const [result] = await db.batch([
  db.prepare(`UPDATE penny_polls SET closed_at=? WHERE id=? AND ${target}=? AND closed_at IS NULL RETURNING id`).bind(now, id, destination),
  db.prepare(`INSERT INTO audit_entries(id,actor_type,actor_id,action,entity_type,entity_id,occurred_at,created_at,updated_at)
   SELECT ?,'operator',?,'poll.closed','poll',?,?,?,? WHERE changes()>0`).bind(createUlid(), actor, id, now, now, now),
 ])
 if (!result.results.length) throw new NativeError('not_found', 404)
}

export async function submitPollAnswer(database: DatabaseConnection, identity: RequesterReference, kind: PollTarget,
 slug: string, answer: PollAnswer) {
 const db = database.binding
 await checkOpenPoll(db, kind, slug, answer)
 try {
  await requesterWrite(database, identity, [
   db.prepare(`INSERT INTO penny_poll_answers(poll_id,requester_id,choice,updated_at) VALUES(?,?,?,?)
    ON CONFLICT(poll_id,requester_id) DO UPDATE SET choice=excluded.choice,updated_at=excluded.updated_at
    WHERE choice<>excluded.choice`).bind(answer.pollId, identity.requesterId, answer.choice, new Date().toISOString()),
  ], pollAnswerAdmission(kind, slug, answer.pollId))
 } catch (error) {
  if (error instanceof RequestLifecycleError) throw await dataOperationInProgress(db) ?? error
  throw error
 }
}

export async function checkOpenPoll(db: D1Database, kind: PollTarget, slug: string, { pollId, choice }: PollAnswer) {
 const poll = await readPublicPoll(db, kind, slug)
 if (!poll || poll.id !== pollId) throw new NativeError('poll_closed', 409)
 if (choice >= poll.choices.length) throw new NativeError('validation_failed', 400)
}

export function pollAnswerAdmission(kind: PollTarget, slug: string, pollId: string) {
 return {
  sql: `EXISTS(SELECT 1 FROM data_state WHERE singleton=1 AND phase='idle')
    AND EXISTS(SELECT 1 FROM penny_polls WHERE id=? AND closed_at IS NULL AND ${targets[kind].key}=(${publicTarget(kind)}))`,
  values: [pollId, slug],
 }
}
