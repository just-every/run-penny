import { applyD1Migrations, reset } from 'cloudflare:test'
import { expect, inject, it } from 'vitest'
import type { Archive } from '../../src/core/features/data/archive'
import type { EvidenceBatchPreview, EvidenceBatchResult } from '../../src/core/features/triage/evidence-batch-types'
import { assign, catalog, good, peer } from './ownership-fixture'
import { call, env, mockMail, owner } from './support'

const path = '/api/operator/triage/evidence/batches'

it('[TRIAGE-005] previews, applies and conditionally undoes one audited batch on 200 inbox items through native operator routes', async () => {
  await reset()
  mockMail()
  const migrations = inject('migrations') as { name: string }[]
  const upgrade = migrations.findIndex(row => row.name.startsWith('0114_'))
  await applyD1Migrations(env.DB, migrations.slice(0, upgrade) as never)
  const cookie = await owner(), self = (await catalog(cookie)).operators[0]
  const member = await peer(cookie)
  const ids: string[] = []
  for (let index = 0; index < 201; index++) {
    const evidence = await good<{ id: string }>('/api/operator/evidence', {
      sourceType: 'interview', wording: `Private finance workflow [${index + 1}]`, observedAt: '2026-10-18T00:00:00Z',
    }, cookie, 'POST', 201)
    ids.push(evidence.id)
  }
  const control = ids.pop()!
  const tag = await good<{ id: string }>('/api/operator/catalog/tags', { name: 'Batch review' }, cookie, 'POST', 201)
  const original = await good<{ id: string }>('/api/operator/catalog/tags', { name: 'Prior context' }, cookie, 'POST', 201)
  await good(`/api/operator/evidence/${ids[0]}/tag`, { tagId: original.id }, cookie, 'PUT')
  await assign('evidence', ids[0], self.id, cookie)
  await assign('evidence', ids[4], self.id, cookie)
  const snapshot = async () => (await env.DB.batch<Record<string, unknown>>([
    env.DB.prepare('SELECT * FROM evidence_items ORDER BY id'),
    env.DB.prepare('SELECT * FROM evidence_versions ORDER BY id'),
    env.DB.prepare('SELECT * FROM evidence_tag_assignments ORDER BY evidence_id,tag_id'),
    env.DB.prepare('SELECT * FROM penny_evidence_owners ORDER BY evidence_id'),
  ])).map(result => result.results)
  const initial = await snapshot()
  await applyD1Migrations(env.DB, migrations as never)
  await applyD1Migrations(env.DB, migrations as never)
  expect(await snapshot()).toEqual(initial)
  const input = { evidenceIds: ids, tagId: tag.id, operatorId: member.id }
  const preview = (body: typeof input, headers = member.cookie) => good<EvidenceBatchPreview>(path + '/preview', body, headers)
  const audit = async () => (await env.DB.prepare("SELECT action,actor_id,entity_id FROM audit_entries WHERE entity_type='evidence_batch' ORDER BY action").all()).results

  expect((await call(path + '/preview', input)).status).toBe(401)
  expect((await call(path + '/preview', input, { ...cookie, Origin: 'https://other.example.test' })).status).toBe(403)
  expect((await call(path + '/preview', { ...input, evidenceIds: [ids[0], ids[0]] }, cookie)).status).toBe(400)
  expect((await call(path + '/preview', { ...input, evidenceIds: [...ids, control] }, cookie)).status).toBe(400)
  const mixedInput = { evidenceIds: [ids[4], 'unavailable-evidence'], tagId: tag.id, operatorId: 'unavailable-operator' }
  expect((await preview(mixedInput)).items).toEqual([
    { id: ids[4], canTag: true, canAssign: false },
    { id: 'unavailable-evidence', canTag: false, canAssign: false },
  ])

  const stale = await preview(input)
  const [latest] = await good<{ id: string }[]>(`/api/operator/evidence/${ids[2]}/versions`, undefined, cookie)
  const edit = (id: string, version: string, wording: string) => good(`/api/operator/evidence/${id}/wording`, { wording, expectedVersionId: version }, cookie, 'PATCH')
  await edit(ids[2], latest.id, 'Clarified before apply')
  const changedSincePreview = await snapshot()
  const payload = (plan: EvidenceBatchPreview, body = input) => ({ ...body, id: plan.id, revision: plan.revision })
  expect((await call(path, payload(stale), member.cookie)).status).toBe(409)
  expect(await snapshot()).toEqual(changedSincePreview)
  expect(await audit()).toEqual([])

  const plan = await preview(input)
  expect(plan.items).toEqual(ids.map(id => ({ id, canTag: true, canAssign: true })))
  expect((await call(path, payload(plan), cookie)).status).toBe(409)
  const result = await good<EvidenceBatchResult>(path, payload(plan), member.cookie, 'POST', 201)
  expect(result).toEqual({ id: plan.id, selected: 200, eligible: 200, changed: 200 })
  expect(await good(path, payload(plan), member.cookie, 'POST', 201)).toEqual(result)
  expect((await call(path, payload(plan, { ...input, evidenceIds: [control, ...ids.slice(1)] }), member.cookie)).status).toBe(409)
  const tagged = (await env.DB.prepare('SELECT evidence_id FROM evidence_tag_assignments WHERE tag_id=? ORDER BY evidence_id').bind(tag.id).all()).results
  const assigned = (await env.DB.prepare('SELECT evidence_id FROM penny_evidence_owners WHERE operator_id=? ORDER BY evidence_id').bind(member.id).all()).results
  const expected = [...ids].sort().map(evidence_id => ({ evidence_id }))
  expect(tagged).toEqual(expected)
  expect(assigned).toEqual(expected)
  expect(await audit()).toEqual([{ action: 'triage.batch_applied', actor_id: member.id, entity_id: result.id }])

  await assign('evidence', ids[0], null, cookie)
  const [version] = await good<{ id: string }[]>(`/api/operator/evidence/${ids[1]}/versions`, undefined, cookie)
  await edit(ids[1], version.id, 'The customer corrected the intake note')
  await good(`/api/operator/evidence/${ids[3]}/tag`, { tagId: original.id }, cookie, 'PUT')
  const doomed = await preview({ ...input, operatorId: self.id })
  await good(`/api/operator/settings/operators/${member.nativeId}`, {}, cookie, 'DELETE')
  const beforeRefusals = await snapshot()
  expect((await call(path, payload(doomed, { ...input, operatorId: self.id }), member.cookie)).status).toBe(401)
  const undoPath = `${path}/${result.id}/undo`
  expect((await call(undoPath, {}, member.cookie)).status).toBe(401)
  expect(await snapshot()).toEqual(beforeRefusals)
  expect(await audit()).toHaveLength(1)

  const undone = await good(undoPath, {}, cookie)
  expect(undone).toEqual({ id: result.id, restored: 198, skipped: 2 })
  expect(await good(undoPath, {}, cookie)).toEqual(undone)
  expect(await audit()).toEqual([
    { action: 'triage.batch_applied', actor_id: member.id, entity_id: result.id },
    { action: 'triage.batch_undone', actor_id: self.id, entity_id: result.id },
  ])
  const after = await snapshot()
  expect(after[0]).toEqual(beforeRefusals[0])
  expect(after[1]).toEqual(beforeRefusals[1])
  expect(after[2]).toEqual(beforeRefusals[2].filter(row => row.tag_id === original.id || [ids[0], ids[1]].includes(String(row.evidence_id))))
  expect(after[3]).toEqual([
    ...beforeRefusals[3].filter(row => [ids[0], ids[1]].includes(String(row.evidence_id))),
    ...initial[3].filter(row => row.evidence_id === ids[4]),
  ].sort((a, b) => String(a.evidence_id).localeCompare(String(b.evidence_id))))

  const mixed = await preview(mixedInput, cookie)
  const beforeMixed = await snapshot()
  expect(await good(path, payload(mixed, mixedInput), cookie, 'POST', 201))
    .toEqual({ id: mixed.id, selected: 2, eligible: 1, changed: 1 })
  const afterMixed = await snapshot()
  expect(afterMixed[3]).toEqual(beforeMixed[3])
  expect(afterMixed[2].filter(row => !beforeMixed[2].some(prior => prior.evidence_id === row.evidence_id && prior.tag_id === row.tag_id)))
    .toMatchObject([{ evidence_id: ids[4], tag_id: tag.id }])
  const { archive } = await good<{ archive: Archive }>('/api/operator/data/export', undefined, cookie)
  expect(archive.tables.penny_evidence_batches.find(row => row.id === result.id)).toMatchObject({ held: 1, restored: 198 })
  expect(archive.tables.penny_evidence_batch_items).toHaveLength(201)
  expect(JSON.stringify(archive.tables.penny_evidence_batch_items)).not.toContain('Private finance workflow')

  const target = { table: 'evidence_items', id: ids[4] }
  const erasure = await good<{ planHash: string; counts: Record<string, number>; blockedCopies: unknown[] }>('/api/operator/data/erasure/preview', target, cookie)
  expect(erasure.counts.penny_evidence_batch_items).toBe(2)
  expect(erasure.blockedCopies).toEqual([])
  expect(await good('/api/operator/data/erasure', { ...target, planHash: erasure.planHash }, cookie)).toMatchObject({ status: 'complete' })
  expect(await env.DB.prepare('SELECT count(*) AS n FROM penny_evidence_batch_items WHERE evidence_id=?').bind(target.id).first('n')).toBe(0)
  expect(await good(undoPath, {}, cookie)).toEqual(undone)
  expect(await audit()).toEqual(expect.arrayContaining([
    { action: 'triage.batch_applied', actor_id: member.id, entity_id: result.id },
    { action: 'triage.batch_undone', actor_id: self.id, entity_id: result.id },
  ]))
})

it('[TRIAGE-005] accepts a full batch of long restored evidence identifiers', async () => {
  await reset()
  await applyD1Migrations(env.DB, inject('migrations'))
  mockMail()
  const cookie = await owner()
  const ids = Array.from({ length: 200 }, (_, index) => '証'.repeat(156) + String(index).padStart(4, '0'))
  const now = new Date().toISOString()
  await env.DB.prepare(`INSERT INTO evidence_items(id,source_type,observed_at,review_state,created_at,updated_at)
    SELECT value,'interview',?,'unreviewed',?,? FROM json_each(?)`).bind(now, now, now, JSON.stringify(ids)).run()
  const tag = await good<{ id: string }>('/api/operator/catalog/tags', { name: 'Restored feedback' }, cookie, 'POST', 201)
  const input = { evidenceIds: ids, tagId: tag.id }
  const plan = await good<EvidenceBatchPreview>(path + '/preview', input, cookie)
  expect(plan.items).toEqual(ids.map(id => ({ id, canTag: true, canAssign: false })))
  expect(await good(path, { ...input, id: plan.id, revision: plan.revision }, cookie, 'POST', 201))
    .toMatchObject({ changed: ids.length })
})
