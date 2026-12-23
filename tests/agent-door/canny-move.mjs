import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { chmod, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { errorCode } from '../../base/modules/agent-door/conformance/protocol.mjs'
import { startBrowserRuntime } from '../browser/base-runtime.mjs'
import { manifest, source } from '../fixtures/canny-move/manifest.mjs'
import { writeSlice } from '../fixtures/canny-move/slice.mjs'
import { authorize, ownerCookie } from './company.mjs'

// IMP-001, IMP-002, IMP-007. An agent moves an invented company off Canny: it checks the
// saved pages as Canny writes them, the owner applies them, and the agent publishes what
// was public and finds everyone who still waits. Nothing is lost, doubled or mailed.
const folder = await mkdtemp(join(tmpdir(), 'penny-canny-')), account = await writeSlice(folder), setup = randomUUID(), mail = []
await chmod(folder, 0o700)
await writeFile(join(folder, 'source.json'), JSON.stringify(manifest(folder)), { mode: 0o600 })
const runtime = await startBrowserRuntime({ bindings: { SETUP_TOKEN: setup }, mailService: async request => { mail.push(await request.text()); return new Response(null, { status: 202, headers: { 'x-message-id': 'move-' + mail.length } }) } })
try {
  const { origin } = runtime, cookie = await ownerCookie(origin, setup), c = await authorize(runtime, cookie)
  const tools = (await c.mcp('tools/list')).result.tools
  const attempt = (name, args) => c.tool('penny.' + name, tools.find(tool => tool.name === 'penny.' + name).annotations.readOnlyHint ? args : { idempotency_key: randomUUID(), ...args })
  const call = async (name, args = {}) => { const answer = await attempt(name, args); assert.equal(errorCode(answer), null, name + ' ' + JSON.stringify(answer)); return answer.result.structuredContent }
  const native = async (path, body) => {
    const response = await fetch(origin + '/api/operator/feedback-import/' + path, { method: body ? 'POST' : 'GET', headers: { Origin: origin, Cookie: cookie, 'Content-Type': 'application/json' }, body: body && JSON.stringify(body) })
    assert.ok(response.ok, `${path} HTTP ${response.status} ${response.ok ? '' : await response.text()}`)
    return response.json()
  }
  const one = async (sql, ...values) => (await runtime.db.prepare(sql).bind(...values).all()).results[0]
  const settle = async (id, state) => { for (let step = 0; step < 60; step++) { const job = await native('jobs/' + id); if (job.state === state) return; await runtime.schedule() } assert.fail('The import did not reach ' + state) }
  const count = () => one('SELECT (SELECT COUNT(*) FROM requests) requests,(SELECT COUNT(*) FROM request_vote_contributions) votes,(SELECT COUNT(*) FROM request_comments) comments,(SELECT COUNT(*) FROM requesters) people,(SELECT COUNT(*) FROM feedback_import_records) records')

  // The agent checks the pages before it asks the owner for anything.
  await promisify(execFile)(process.execPath, ['scripts/feedback-command.mjs', 'check', '--source', join(folder, 'source.json'), '--out', join(folder, 'check.json')])
  const checked = JSON.parse(await readFile(join(folder, 'check.json'), 'utf8'))
  assert.equal(checked.ready, true)
  assert.ok(checked.duplicates.some(item => item.kind === 'votes'))

  // The owner's one step on the Data page: read the preview and apply it.
  const input = source(folder), preview = await native('preview', input), before = await count()
  assert.equal(preview.counts.rejected, 0)
  assert.deepEqual(preview.receipt.voteTotals, checked.voteTotals)
  const apply = async () => { const job = await native('apply', { source: input, fingerprint: preview.fingerprint }); await settle(job.id, 'completed'); return job.id }
  const job = await apply(), moved = await count(), voters = new Set(account.votes.map(vote => vote.post.id + vote.voter.id))
  assert.deepEqual([moved.requests, moved.votes, moved.comments], [account.posts.length, voters.size, account.comments.length])

  // Every total agrees with Canny, or the receipt names the post and the reason.
  const { voteTotals } = (await native(`jobs/${job}/receipt`))
  const arrived = new Map((await runtime.db.prepare("SELECT s.source_id id,(SELECT COUNT(*) FROM request_votes v WHERE v.request_id=s.target_id) n FROM feedback_import_records s WHERE s.target_kind='posts'").all()).results.map(row => [row.id, row.n]))
  assert.deepEqual(new Set(voteTotals.differences.map(item => item.sourceId)), new Set(account.posts.filter(post => arrived.get(post.id) !== post.score).map(post => post.id)))
  assert.ok(voteTotals.different > 0 && voteTotals.differences.every(item => item.reason))
  const merged = account.posts.flatMap(post => post.mergeHistory.map(entry => entry.post))
  for (const post of merged) assert.ok((await one('SELECT 1 found FROM evidence_versions WHERE instr(wording,?)=1', post.title))?.found, post.title)

  // The same files again change nothing. Undo removes everything, and a new review brings it back.
  assert.equal(await apply(), job)
  assert.deepEqual(await count(), moved)
  await native(`jobs/${job}/undo`, {}); await settle(job, 'undone')
  assert.deepEqual(await count(), before)
  await apply()
  assert.deepEqual(await count(), moved)

  // The agent puts back what was public, with its names and comments. The private board and staff comments stay private.
  const held = (await call('search', { moderation: 'awaiting_review' })).items.concat((await call('search', { moderation: 'awaiting_review', page: 2 })).items)
  const shown = await call('moderation.publish_imported', { slugs: held.map(item => item.slug), names: true, comments: true })
  const hidden = new Set(account.boards.filter(board => board.isPrivate).map(board => board.id))
  const open = account.comments.filter(comment => !comment.internal && !comment.private && !account.boards.some(board => board.id === comment.board.id && (board.isPrivate || board.privateComments)))
  assert.deepEqual(shown.comments, { published: open.length, stillHeld: 0 })
  const visible = (await runtime.db.prepare("SELECT s.source_id id,c.public_author_display_name name,c.published_at date FROM request_comments c JOIN feedback_import_records s ON s.target_kind='comments' AND s.target_id=c.id WHERE c.moderation_state='approved'").all()).results
  const byId = (a, b) => a.id.localeCompare(b.id)
  assert.deepEqual(visible.sort(byId), open.map(comment => ({ id: comment.id, name: comment.author.name, date: comment.created })).sort(byId))
  const named = account.posts.find(post => post.author && !hidden.has(post.board.id))
  assert.equal((await one("SELECT r.public_author_display_name name FROM requests r JOIN feedback_import_records s ON s.target_kind='posts' AND s.target_id=r.id WHERE s.source_id=?", named.id)).name, named.author.name)
  assert.equal(shown.published.length, account.posts.filter(post => !hidden.has(post.board.id)).length)
  assert.equal(shown.held.length, account.posts.filter(post => hidden.has(post.board.id)).length)

  // What Canny had already merged stays attached when the request gets a new vote later.
  const joined = account.posts.find(post => post.mergeHistory.length), kept = await one("SELECT r.id,r.slug FROM requests r JOIN feedback_import_records s ON s.target_kind='posts' AND s.target_id=r.id WHERE s.source_id=?", joined.id)
  const attached = async () => (await one('SELECT COUNT(*) n FROM request_evidence_links WHERE request_id=?', kept.id)).n, links = await attached()
  assert.equal(links, 1 + joined.mergeHistory.length)
  const newcomer = await one('SELECT id FROM requesters WHERE id NOT IN (SELECT requester_id FROM request_votes WHERE request_id=?) LIMIT 1', kept.id)
  await call('votes.record_proxy', { slug: kept.slug, requesterId: newcomer.id, source: 'Phone call' })
  assert.equal(await attached(), links)

  // The promised feature ships. Penny mails nobody, and says exactly who still has to hear.
  const promise = account.posts.find(post => post.title.startsWith('Waitlist')), slug = held.find(item => item.title === promise.title).slug
  assert.equal((await call('requests.waiting', { slug })).latestUpdate, null)
  const request = await call('requests.get', { slug })
  assert.deepEqual([request.imported.sourceId, request.publicEta], [promise.id, '2026-12'])
  const { updateId } = await call('requests.set_status', { slug, revision: request.revision, status: 'shipped', body: 'A cancelled place now goes to the next person on the waitlist.' })
  const waiting = await call('requests.waiting', { slug }), asked = new Set(account.votes.filter(vote => vote.post.id === promise.id).map(vote => vote.voter.id))
  assert.deepEqual(new Set(waiting.people.map(person => person.source.userId)), asked)
  assert.equal((await call('requests.deliveries', { slug })).importedWaiting, asked.size)
  assert.equal(waiting.reported.length, 0)
  // One of them told another tool to stop. Penny holds no address of theirs, only the saved import does.
  const quiet = waiting.people[0].source.userId, { email } = account.users.find(user => user.id === quiet)
  await call('stops.take', { stops: [{ email, at: '2026-11-02', said_to: 'Buoy, a reply to a letter' }] })
  const told = (await call('requests.waiting', { slug })).people.filter(person => person.stopped)
  assert.deepEqual(told.map(person => [person.source.userId, person.stopped]), [[quiet, 'They said stop on 2026-11-02 (Buoy, a reply to a letter).']])
  assert.deepEqual((await call('requests.askers', { slug })).people.filter(person => person.whoTells === 'nobody').map(person => [person.imported.userId, person.reason]), [[quiet, 'unsubscribed']])
  await call('notes.add', { slug, body: `Told by email from our own tool about ${updateId}: ${waiting.people.map(person => person.name).join(', ')}.` })
  assert.equal((await call('requests.waiting', { slug })).reported.length, 1)
  await runtime.schedule()
  assert.equal(mail.length, 0)

  // A Canny voter signs in to Penny and votes again, so one person counts twice until the owner joins the two.
  const old = await one(`SELECT s.target_id id,s.source_id userId,r.slug FROM request_vote_contributions v JOIN requests r ON r.id=v.request_id JOIN penny_request_status t ON t.request_id=r.id
    JOIN feedback_import_records s ON s.target_kind='users' AND s.target_id=v.requester_id WHERE t.status='open' AND r.published_at IS NOT NULL AND s.source_id!=? ORDER BY r.slug,s.source_id LIMIT 1`, quiet)
  const oldId = old.id, known = account.users.find(user => user.id === old.userId)
  const visitor = async (path, body, token) => { const response = await fetch(origin + '/api/public/' + path, { method: 'POST', headers: { Origin: origin, 'Content-Type': 'application/json', ...(token && { Authorization: 'Bearer ' + token }) }, body: JSON.stringify(body) }); assert.ok(response.ok, `${path} HTTP ${response.status}`); return response }
  await visitor('identity/email', { email: known.email, displayName: known.name })
  const { token } = await (await visitor('identity/email/verify', { token: mail.pop().match(/#token=([\w-]+)/)[1] })).json()
  const voted = () => one('SELECT (SELECT COUNT(*) FROM request_votes WHERE request_id=r.id) n FROM requests r WHERE slug=?', old.slug), once = await voted()
  await visitor(`requests/${old.slug}/vote`, {}, token)
  assert.equal((await voted()).n, once.n + 1)
  const newId = (await one('SELECT requester_id id FROM requester_addresses WHERE email=?', known.email.toLowerCase())).id
  // The owner also wrote down things about the old record: a note and a custom field.
  const operator = async (path, method, body) => { const response = await fetch(origin + '/api/operator/' + path, { method, headers: { Origin: origin, Cookie: cookie, 'Content-Type': 'application/json' }, body: JSON.stringify(body) }); assert.ok(response.ok, `${path} HTTP ${response.status}`); return response.json() }
  await call('notes.add', { slug: old.slug, body: `Asked ${oldId} by phone.` })
  const field = await operator('settings/custom-fields', 'POST', { entityType: 'requester', name: 'Plan', fieldType: 'text' })
  await operator(`custom-fields/requester/${field.id}/${oldId}`, 'PUT', { value: 'Team' })
  const about = id => one(`SELECT (SELECT COUNT(*) FROM request_notes WHERE instr(body,?1)>0) notes,(SELECT COUNT(*) FROM custom_field_values WHERE entity_id=?1) fields,(SELECT COUNT(*) FROM requester_update_permissions) permissions`, id)
  const whole = await about(oldId), nothing = { notes: 0, fields: 0, permissions: whole.permissions }
  assert.deepEqual([whole.notes, whole.fields, await about(newId)], [1, 1, nothing])
  // The agent reads what would move. Acting alone it joins nothing; the owner says yes on the page it names.
  const pair = { customerId: oldId, otherCustomerId: newId }, plan = await call('people.join_preview', pair)
  assert.deepEqual([plan.stays.id, plan.leaves.id, plan.leaves.imported.userId, plan.moves.sameVotes, plan.canUndo], [newId, oldId, known.id, 1, false])
  const asks = await call('people.join', { ...pair, planHash: plan.planHash })
  assert.equal(asks.joined, false)
  assert.match(asks.ownerPage, new RegExp(`item=${oldId}&join=${newId}$`))
  const yes = await fetch(`${origin}/api/operator/requesters/${oldId}/join`, { method: 'POST', headers: { Origin: origin, Cookie: cookie, 'Content-Type': 'application/json' }, body: JSON.stringify({ otherId: newId, planHash: plan.planHash }) })
  assert.equal(yes.status, 200)
  assert.deepEqual(await voted(), once)
  assert.equal((await one('SELECT COUNT(*) n FROM request_vote_contributions WHERE requester_id=?', oldId)).n, 0)
  assert.deepEqual([await about(newId), await about(oldId)], [whole, nothing])
  // The files of the move still count as applied, and nobody comes twice.
  const joinedCount = await count()
  await apply()
  assert.deepEqual(await count(), joinedCount)
  assert.equal(mail.length, 0)
  console.log(JSON.stringify({ posts: account.posts.length, votes: voters.size, comments: account.comments.length, explained: voteTotals.different, published: shown.published.length, waiting: asked.size, mail: mail.length }))
} finally {
  await runtime.close()
  await rm(folder, { recursive: true, force: true })
}
