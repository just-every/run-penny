import assert from 'node:assert/strict'

const path = '/api/operator/triage/evidence/batches'
const phrase = 'Invoice export evidence for bulk triage'

export async function proveEvidenceBulk({ page, peerPage, peer, self, runtime, inspect }) {
  const { origin, db } = runtime
  async function json(client, route, body, expected = 200, method = body === undefined ? 'GET' : 'POST') {
    const response = await client.request.fetch(origin + route, {
      method, headers: { Origin: origin }, ...(body === undefined ? {} : { data: body }),
    })
    assert.equal(response.status(), expected, `[TRIAGE-005] ${method} ${route}`)
    return response.json()
  }
  const ids = Array.from({ length: 200 }, () => crypto.randomUUID()), control = crypto.randomUUID()
  const now = new Date().toISOString()
  const entries = JSON.stringify([...ids, control])
  await db.batch([
    db.prepare(`INSERT INTO evidence_items(id,source_type,observed_at,review_state,created_at,updated_at)
      SELECT value,'interview',?,'unreviewed',?,? FROM json_each(?)`).bind(now, now, now, entries),
    db.prepare(`INSERT INTO evidence_versions(id,evidence_id,version_number,wording,created_at,updated_at)
      SELECT value||'-version',value,1,CASE WHEN value=? THEN 'Unselected control evidence' ELSE ?||' '||(key+1) END,?,?
      FROM json_each(?)`).bind(control, phrase, now, now, entries),
  ])
  const tag = await json(page, '/api/operator/catalog/tags', { name: 'Finance evidence review' }, 201)
  const native = await json(page, '/api/operator/settings/operators')
  const nativePeer = native.operators.find(operator => operator.email === 'accountable-peer@example.test')
  assert.ok(nativePeer)
  const before = await metadata()
  const input = { evidenceIds: ids, tagId: tag.id, operatorId: self.id }
  const preview = await json(peerPage, path + '/preview', input)
  assert.ok(preview.items.every(item => item.canTag && item.canAssign))

  await page.goto(origin + '/app/feedback?q=' + encodeURIComponent(phrase))
  const bulk = page.getByRole('region', { name: 'Bulk evidence actions' })
  const form = bulk.getByRole('form', { name: 'Preview bulk evidence changes' })
  const selection = label => bulk.getByRole('status').filter({ hasText: label })
  const first = page.getByRole('checkbox', { name: /^Select evidence Invoice export evidence for bulk triage \d+$/ }).first()
  await first.focus()
  await first.press('Space')
  await selection(/^1 selected/).waitFor()
  await bulk.getByRole('button', { name: 'Clear current page' }).click()
  assert.equal(await first.isChecked(), false)

  const pager = page.getByRole('navigation', { name: 'List pages' })
  const selectPage = bulk.getByRole('button', { name: 'Select current page' })
  for (let index = 0; index < 8; index++) {
    await pager.getByRole('status').filter({ hasText: `200 results · Page ${index + 1} of 8` }).waitFor()
    await selection(new RegExp(`^${index * 25} selected · 0 on this page$`)).waitFor()
    await selectPage.click()
    await selection(new RegExp(`^${(index + 1) * 25} selected · 25 on this page$`)).waitFor()
    if (index < 7) await pager.getByRole('link', { name: 'Next page' }).click()
  }
  await form.getByLabel('Add tag', { exact: true }).selectOption(tag.id)
  await form.getByLabel('Assign owner', { exact: true }).selectOption(peer.id)
  await json(page, `/api/operator/settings/operators/${nativePeer.id}`, {}, 200, 'DELETE')
  await json(peerPage, path, { ...input, id: preview.id, revision: preview.revision }, 401)
  assert.deepEqual(await metadata(), before, 'Revoked batch writes leave all evidence untouched')

  await form.getByRole('button', { name: 'Preview batch' }).click()
  await bulk.getByText('0 can be assigned', { exact: true }).waitFor()
  await bulk.getByText('View eligibility by item', { exact: true }).click()
  assert.equal(await bulk.getByText('Tag eligible · Assignment refused', { exact: true }).count(), ids.length)
  await form.getByLabel('Assign owner', { exact: true }).selectOption(self.id)
  await form.getByRole('button', { name: 'Preview batch' }).click()
  await selection(/^200 eligible · 0 refused$/).waitFor()
  await bulk.getByText('200 can be assigned', { exact: true }).waitFor()
  assert.deepEqual(await metadata(), before, 'Preview leaves every evidence row untouched')
  await bulk.getByText('View eligibility by item', { exact: true }).click()
  await inspect(page, 'inbox-batch-preview', { detail: bulk })

  const response = page.waitForResponse(reply => new URL(reply.url()).pathname === path && reply.request().method() === 'POST')
  await bulk.getByRole('button', { name: 'Apply batch', exact: true }).press('Enter')
  const applied = await response
  assert.equal(applied.status(), 201)
  const batch = await applied.json()
  assert.deepEqual({ selected: batch.selected, eligible: batch.eligible, changed: batch.changed }, { selected: 200, eligible: 200, changed: 200 })
  await selection(/^Batch changed 200 of 200 selected evidence items/).and(page.locator(':focus')).waitFor()
  await page.keyboard.press('Tab')
  const undo = bulk.getByRole('button', { name: 'Undo batch' })
  assert.equal(await undo.evaluate(button => button === document.activeElement), true)
  assert.deepEqual(await metadata(), [
    [...ids].sort().map(evidence_id => ({ evidence_id, tag_id: tag.id })),
    [...ids].sort().map(evidence_id => ({ evidence_id, operator_id: self.id })),
  ])

  const card = page.locator('section[id^="evidence-"]').first()
  const edited = (await card.getAttribute('id')).slice('evidence-'.length)
  const ownerField = card.getByRole('combobox', { name: 'Accountable owner' })
  await ownerField.locator(`option:checked[value="${self.id}"]`).waitFor({ state: 'attached' })
  await ownerField.selectOption('')
  await card.getByRole('button', { name: 'Save owner', exact: true }).click()
  await card.getByRole('status').filter({ hasText: 'Owner saved.' }).waitFor()
  await json(peerPage, `${path}/${batch.id}/undo`, {}, 401)
  await undo.press('Enter')
  await selection(/^Undo complete\. 199 restored · 1 skipped\.$/).and(page.locator(':focus')).waitFor()
  assert.deepEqual(await metadata(), [
    [{ evidence_id: edited, tag_id: tag.id }],
    [{ evidence_id: edited, operator_id: null }],
  ])
  assert.deepEqual((await db.prepare('SELECT action,actor_id FROM audit_entries WHERE entity_type=? AND entity_id=? ORDER BY action')
    .bind('evidence_batch', batch.id).all()).results, [
    { action: 'triage.batch_applied', actor_id: self.id },
    { action: 'triage.batch_undone', actor_id: self.id },
  ])

  async function metadata() {
    return (await db.batch([
      db.prepare('SELECT evidence_id,tag_id FROM evidence_tag_assignments WHERE evidence_id IN (SELECT value FROM json_each(?)) ORDER BY evidence_id,tag_id').bind(entries),
      db.prepare('SELECT evidence_id,operator_id FROM penny_evidence_owners WHERE evidence_id IN (SELECT value FROM json_each(?)) ORDER BY evidence_id').bind(entries),
    ])).map(result => result.results)
  }
}
