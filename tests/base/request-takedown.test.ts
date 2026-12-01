import { applyD1Migrations } from 'cloudflare:test'
import { afterAll, expect, inject, it, vi } from 'vitest'
import { call, env, messages, mockMail, owner, requester } from './support'
import { good, peer } from './ownership-fixture'

afterAll(() => vi.restoreAllMocks())

it('[REQ-041] removes, restores and permanently deletes published feedback through the native Worker', async () => {
  const migrations = inject('migrations')
  const previous = migrations.filter(migration => !migration.name.includes('request_takedown'))
  const added = migrations.filter(migration => !previous.includes(migration))
  await applyD1Migrations(env.DB, previous)
  mockMail()
  const operator = await owner()
  await good('/api/operator/boards', { slug: 'takedown', name: 'Takedown', visibility: 'public' }, operator, 'POST', 201)
  const category = await good<{ id: string }>('/api/operator/boards/takedown/categories', { name: 'Reporting' }, operator, 'POST', 201)
  await good('/api/operator/boards/takedown', { categoryMode: 'optional' }, operator, 'PATCH')
  const author = await requester('Request author')

  const title = 'Monthly reporting permissions'
  const request = await good<{ slug: string }>('/api/public/requests', {
    title, description: 'Original evidence from the author', boardSlug: 'takedown', categoryId: category.id, idempotencyKey: crypto.randomUUID(),
  }, author, 'POST', 201)
  const slug = request.slug
  const publicPath = `/api/public/requests/${slug}`
  const documentPath = `/portal/feedback/${slug}`
  const path = `/api/operator/requests/${slug}`
  const snapshot = async () => (await env.DB.prepare('SELECT * FROM requests WHERE slug=?').bind(slug).first<Record<string, unknown>>())!
  const previousRow = await snapshot()
  await applyD1Migrations(env.DB, added)
  const upgradedRow = { ...previousRow, removed_publication_at: null, removal_reason: null, permanently_deleted_at: null }
  expect(await snapshot()).toEqual(upgradedRow)
  await applyD1Migrations(env.DB, added)
  expect(await snapshot()).toEqual(upgradedRow)

  const member = await peer(operator, 'takedown-member@example.test')
  const follower = await requester('Second supporter')
  await good(`/api/operator/moderation/${slug}`, {
    verdict: 'approved', displayName: 'Request author', title, description: 'Approved wording', boardSlug: 'takedown', categoryId: category.id,
  }, operator)
  expect((await call(`${publicPath}/vote`, {}, follower)).status).toBe(204)
  expect((await call(`${publicPath}/follow`, {}, follower)).status).toBe(204)
  const comment = await good<{ id: string }>(`${path}/comments`, { body: 'Approved public discussion' }, operator, 'POST', 201)
  await good(`${path}/status-updates`, { status: 'planned', body: 'Approved status wording' }, operator)
  const settingsPath = '/api/operator/settings/status-roadmap'
  const { settings } = await good<{ settings: Record<string, unknown> }>(settingsPath, undefined, operator)
  await good(settingsPath, { ...settings, source: 'request_statuses', boardSlugs: ['takedown'] }, operator, 'PUT')

  const id = String(previousRow.id)
  const evidence = await env.DB.prepare('SELECT e.* FROM evidence_items e JOIN request_evidence_links l ON l.evidence_id=e.id WHERE l.request_id=?').bind(id).first<{ id: string }>()
  expect(evidence).toBeTruthy()
  const versions = () => env.DB.prepare('SELECT * FROM evidence_versions WHERE evidence_id=? ORDER BY version_number').bind(evidence!.id).all().then(result => result.results)
  const originalVersions = await versions()
  expect(originalVersions).not.toHaveLength(0)
  const activity = (identity: Record<string, string>) => good<Record<string, unknown[]>>('/api/public/requester/activity', undefined, identity)
  const before = await good(publicPath)
  expect(before).toMatchObject({ slug, status: 'planned', voteCount: 2, commentCount: 1 })
  const following = (await activity(follower)).follows
  expect(following).toMatchObject([{ slug, available: 1 }])
  const search = () => good<{ slug: string }[]>(`/api/public/requests?q=${encodeURIComponent(title)}`)
  const board = async () => (await good<{ slug: string; requestCount: number; categories: { id: string; requestCount: number }[] }[]>('/api/public/boards')).find(board => board.slug === 'takedown')!
  const roadmap = () => good<{ slug: string }[]>('/api/public/roadmap')
  const originalBoard = await board()
  expect(originalBoard).toMatchObject({ requestCount: 1, categories: [{ id: category.id, requestCount: 1 }] })
  const originalRoadmap = await roadmap()
  expect(originalRoadmap).toMatchObject([{ slug, status: 'planned', voteCount: 2 }])
  expect(await search()).toMatchObject([{ slug }])
  expect((await call(documentPath)).status).toBe(200)

  const reason = 'This feedback contains information meant for a private channel.'
  const mailCount = messages.length
  expect((await call(`${path}/remove`, { reason })).status).toBe(401)
  expect((await call(`${path}/remove`, { reason }, { ...operator, Origin: 'https://elsewhere.test' })).status).toBe(403)
  expect((await call(`${path}/remove`, { reason: '   ' }, operator)).status).toBe(400)
  expect((await call(`${path}/delete`, { confirm: true }, operator)).status).toBe(409)
  const removals = await Promise.all([call(`${path}/remove`, { reason }, member.cookie), call(`${path}/remove`, { reason }, member.cookie)])
  expect(removals.map(response => response.status).sort()).toEqual([200, 409])
  expect((await call(publicPath)).status).toBe(404)
  expect((await call(documentPath)).status).toBe(404)
  expect(await search()).toEqual([])
  expect(await board()).toMatchObject({ requestCount: 0, categories: [{ id: category.id, requestCount: 0 }] })
  expect(await roadmap()).toEqual([])
  expect((await call(`${publicPath}/vote`, {}, follower)).status).toBe(404)
  expect((await call(`${publicPath}/withdraw`, {}, author)).status).toBe(404)
  expect((await call(`${path}/comments`, { body: 'Cannot add a public reply' }, operator)).status).toBe(404)
  expect((await call(`/api/operator/moderation/${slug}`, { verdict: 'approved' }, operator)).status).toBe(404)
  expect((await activity(author)).requests).toMatchObject([{ slug, removalReason: reason }])
  expect((await activity(follower)).follows).toMatchObject([{ slug, available: 0, title: null }])
  expect(await good(`${path}/context`, undefined, member.cookie)).toMatchObject({
    demand: { voteCount: 2 }, comments: [{ id: comment.id }], publication: { canRemove: false, canDelete: false, removalReason: reason },
  })
  expect((await call(`${path}/delete`, { confirm: true }, member.cookie)).status).toBe(403)

  await good(`${path}/restore`, {}, member.cookie)
  expect(await good(publicPath)).toEqual(before)
  expect((await call(documentPath)).status).toBe(200)
  expect(await search()).toMatchObject([{ slug }])
  expect(await board()).toEqual(originalBoard)
  expect(await roadmap()).toEqual(originalRoadmap)
  expect((await activity(follower)).follows).toEqual(following)

  await good(`${path}/remove`, { reason }, operator)
  expect((await call(`${path}/delete`, {}, operator)).status).toBe(400)
  await env.DB.exec("CREATE TRIGGER test_refuse_request_deletion_audit BEFORE INSERT ON audit_entries WHEN NEW.action='request.permanently_deleted' BEGIN SELECT RAISE(ABORT,'audit unavailable'); END")
  expect((await call(`${path}/delete`, { confirm: true }, operator)).status).toBe(503)
  expect(await good(`${path}/context`, undefined, operator)).toMatchObject({ demand: { voteCount: 2 }, comments: [{ id: comment.id }] })
  await env.DB.exec('DROP TRIGGER test_refuse_request_deletion_audit')
  await good(`${path}/delete`, { confirm: true }, operator)
  expect((await call(`${path}/restore`, {}, operator)).status).toBe(409)
  expect((await call(`${path}/context`, undefined, operator)).status).toBe(404)
  expect((await call(documentPath)).status).toBe(404)
  expect((await activity(author)).requests).toEqual([])
  expect((await activity(follower)).follows).toEqual([])
  for (const table of ['request_votes', 'request_vote_contributions', 'request_follows', 'request_follow_contributions', 'request_comments', 'request_status_updates', 'request_content_submissions']) {
    expect(await env.DB.prepare(`SELECT COUNT(*) AS n FROM ${table} WHERE request_id=?`).bind(id).first('n')).toBe(0)
  }
  expect(await env.DB.prepare('SELECT e.* FROM evidence_items e JOIN request_evidence_links l ON l.evidence_id=e.id WHERE l.request_id=?').bind(id).first()).toEqual(evidence)
  expect(await versions()).toEqual(originalVersions)
  const audits = (await env.DB.prepare("SELECT action,actor_id,details_json FROM audit_entries WHERE entity_id=? AND action IN ('request.removed','request.restored','request.permanently_deleted') ORDER BY rowid").bind(id).all()).results
  const ownerId = await env.DB.prepare("SELECT id FROM operators WHERE email='owner@penny.invalid'").first('id')
  expect(audits).toEqual([
    { action: 'request.removed', actor_id: member.id, details_json: null },
    { action: 'request.restored', actor_id: member.id, details_json: null },
    { action: 'request.removed', actor_id: ownerId, details_json: null },
    { action: 'request.permanently_deleted', actor_id: ownerId, details_json: null },
  ])
  expect(messages).toHaveLength(mailCount)
})
