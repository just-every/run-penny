import assert from 'node:assert/strict'
import { fileURLToPath } from 'node:url'
import { moderationJourney } from './moderation-runtime.mjs'

await moderationJourney('import-productboard', async ({ origin, runtime, operator, json, pageFor, capture }) => {
  const page = await pageFor({ cookie: operator.Cookie })
  await page.goto(origin + '/app/data', { waitUntil: 'networkidle' })
  const panel = page.locator('article').filter({ has: page.getByRole('heading', { name: 'Move saved feedback in', exact: true }) })
  await panel.getByLabel('What did you export?').selectOption({ label: 'Productboard CSV exports' })
  const guide = await panel.getByRole('link', { name: 'Productboard file and column guide' }).getAttribute('href')
  assert.equal((await page.request.get(origin + guide)).ok(), true)
  await panel.getByLabel('Productboard workspace name').fill('Northwind')
  for (const [label, file] of [
    ['Hierarchy CSV', 'hierarchy'], ['Linked feedback CSV', 'notes'], ['Contributors CSV', 'users'],
    ['Portal cards supplement', 'cards'], ['Portal votes supplement', 'votes'],
  ]) {
    await panel.getByLabel(label, { exact: true }).setInputFiles(fileURLToPath(new URL('../fixtures/imports/productboard/' + file + '.csv', import.meta.url)))
  }
  const mail = await runtime.db.prepare('SELECT COUNT(*) n FROM notification_outbox').first('n')
  const preview = panel.getByRole('button', { name: 'Preview saved feedback', exact: true })
  const apply = async () => {
    const [response] = await Promise.all([
      page.waitForResponse(response => response.url().endsWith('/feedback-import/apply')),
      panel.getByRole('button', { name: 'Apply reviewed import', exact: true }).click(),
    ])
    assert.ok(response.ok(), `Apply returned ${response.status()}: ${await response.text()}`)
    if (response.status() === 202) await runtime.schedule()
    await panel.getByText('Import complete. Historical people have no sign-in or email permissions.', { exact: true }).waitFor()
  }
  await preview.click()
  await panel.getByRole('heading', { name: 'Preview receipt', exact: true }).waitFor()
  await panel.getByText(/Custom rank/).first().waitFor()
  await panel.getByText('Critical', { exact: true }).waitFor()
  const records = panel.getByRole('table', { name: 'Records Penny creates' })
  assert.equal(await records.getByRole('row', { name: /^Votes / }).getByRole('cell').first().innerText(), '5')
  assert.equal(await records.getByRole('row', { name: /^Evidence on requests / }).getByRole('cell').first().innerText(), '6')
  assert.equal(await runtime.db.prepare('SELECT COUNT(*) n FROM penny_features').first('n'), 0)
  await panel.getByLabel('In discovery', { exact: true }).selectOption('under_review')
  assert.equal(await panel.getByRole('button', { name: 'Apply reviewed import', exact: true }).isEnabled(), false)
  await panel.getByRole('button', { name: 'Preview status mappings', exact: true }).click()
  await panel.getByRole('button', { name: 'Preview status mappings', exact: true }).waitFor({ state: 'hidden' })
  await capture(page, 'productboard-preview', panel)
  await apply()
  const hierarchy = await json('/api/operator/hierarchy', undefined, operator)
  const scheduled = hierarchy.features.find(feature => feature.name === 'Scheduled exports')
  assert.equal(scheduled.demand.evidence, 4)
  assert.equal(scheduled.demand.voters, 4)
  assert.equal(await runtime.db.prepare("SELECT public_state FROM requests WHERE title='Scheduled exports'").first('public_state'), 'under_review')
  assert.equal((await json('/api/public/boards')).some(board => board.name === 'Productboard feedback'), false)

  await page.setViewportSize({ width: 390, height: 844 })
  await preview.click()
  await panel.getByRole('heading', { name: 'Preview receipt', exact: true }).waitFor()
  await capture(page, 'productboard-preview', panel)
  await apply()
  assert.deepEqual(await json('/api/operator/hierarchy', undefined, operator), hierarchy)
  assert.equal(await runtime.db.prepare('SELECT COUNT(*) n FROM ik_jobs').first('n'), 1)
  assert.equal(await runtime.db.prepare('SELECT COUNT(*) n FROM notification_outbox').first('n'), mail)
  assert.equal(runtime.outbox.length, 0)
})
