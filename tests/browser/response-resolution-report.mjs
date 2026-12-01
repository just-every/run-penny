import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { moderationJourney } from './moderation-runtime.mjs'

const dashboard = '/app/reports'
const api = '/api/operator/reports/response-resolution'
const dates = '?from=2026-10-01&to=2026-10-02'

await moderationJourney('response-resolution-report', async ({ runtime, origin, operator, json, send, person, pageFor, capture }) => {
  const customer = await person('finance-customer@example.test', 'Finance customer')
  const requester = { Authorization: `Bearer ${customer.token}` }
  const db = runtime.db
  const at = (request, seconds) => new Date(Date.parse(request.created) + seconds * 1000).toISOString()

  // The native routes create the fixture records. Backdate the relevant event
  // clocks independently of the report query and the live authentication clock.
  async function request(title, created) {
    const description = 'A finance workflow request from the reporting fixture.'
    const { id, slug } = await json('/api/operator/requests', { title, description, boardSlug: 'finance' }, operator, 'POST', 201)
    await json(`/api/operator/moderation/${slug}`, { verdict: 'approved', title, description, boardSlug: 'finance', displayName: 'Product team' }, operator)
    await db.prepare('UPDATE requests SET created_at=?,published_at=? WHERE id=?').bind(created, created, id).run()
    return { id, slug, created }
  }

  async function requesterComment(target) {
    const { id } = await json(`/api/public/requests/${target.slug}/comments`, { body: 'This would help our finance team.' }, requester, 'POST', 201)
    await json(`/api/operator/comments/${id}/moderate`, { verdict: 'approved', publicAuthorDisplayName: 'Finance customer' }, operator)
    await db.prepare('UPDATE request_comments SET created_at=?,published_at=? WHERE id=?').bind(at(target, 1), at(target, 1), id).run()
  }

  async function operatorReply(target, seconds) {
    const { id } = await json(`/api/operator/requests/${target.slug}/comments`, { body: 'Thanks for your feedback. We are reviewing it.' }, operator, 'POST', 201)
    await db.prepare('UPDATE request_comments SET created_at=?,published_at=? WHERE id=?').bind(at(target, seconds), at(target, seconds), id).run()
  }

  const answered = await request('Finance exports with operator reply', '2026-10-01T00:00:00.000Z')
  const shipped = await request('Finance reports mapped to the roadmap', '2026-10-02T23:59:57.000Z')
  const declined = await request('Finance request outside current plans', '2026-10-01T10:00:00.000Z')
  const open = await request('Finance request with customer comments only', '2026-10-02T09:00:00.000Z')
  const before = await request('Finance feedback before the report', '2026-09-30T23:59:59.999Z')
  const after = await request('Finance feedback after the report', '2026-10-03T00:00:00.000Z')
  await requesterComment(answered)
  await requesterComment(open)
  await operatorReply(answered, 2)
  await operatorReply(answered, 8)
  await operatorReply(before, 100)
  await operatorReply(after, 200)

  await json(`/api/operator/requests/${declined.slug}/status-updates`, { status: 'declined', body: 'This request is outside our current plans.' }, operator)
  await db.prepare('UPDATE request_status_updates SET published_at=? WHERE request_id=?').bind(at(declined, 10), declined.id).run()
  await json(`/api/operator/requests/${declined.slug}/decline/reverse`, {}, operator)

  // The private roadmap item is fixture SQL. Its mapping, transitions, and
  // publication enter through native routes.
  const item = 'report-roadmap-item'
  await db.prepare(`INSERT INTO roadmap_items(id,slug,title,summary,status,created_at,updated_at)
    VALUES(?,?,?,?,'planned',?,?)`).bind(item, item, 'Finance roadmap improvement', 'Improve finance workflows.', shipped.created, shipped.created).run()
  const approve = (...requestIds) => json(`/api/operator/roadmap/${item}/approve`, {
    publicTitle: 'Finance roadmap improvement', publicSummary: 'Improve finance workflows.', boardSlug: 'finance', requestIds,
  }, operator)
  await approve(shipped.id)
  const move = status => json(`/api/operator/roadmap/${item}/move`, { status, reason: 'Finance roadmap progress.', idempotencyKey: crypto.randomUUID() }, operator)
  const progress = await move('in_progress')
  await json(`/api/operator/roadmap-updates/${progress.transitionId}/publish`, {}, operator)
  const ship = await move('shipped')
  await db.batch([
    db.prepare('UPDATE roadmap_update_versions SET created_at=?,published_at=? WHERE id=?').bind(at(shipped, 1), at(shipped, 4), progress.transitionId),
    db.prepare('UPDATE roadmap_transitions SET created_at=? WHERE id=?').bind(at(shipped, 20), ship.transitionId),
  ])

  // Response samples are 2, 4 and 10 seconds. Resolution samples are 10 and
  // 20 seconds. The two-sample median averages both values and p90 uses rank 2.
  const report = await json(api + dates, undefined, operator)
  assert.deepEqual(report, {
    window: { from: '2026-10-01', to: '2026-10-02' }, requests: 4,
    response: { count: 3, medianSeconds: 4, p90Seconds: 10 },
    resolution: { count: 2, medianSeconds: 15, p90Seconds: 20 },
  })
  const expectedCsv = [
    ['from_utc', 'through_utc', 'metric', 'requests_in_range', 'measured_requests', 'median_seconds', 'p90_seconds'],
    ['2026-10-01', '2026-10-02', 'response', '4', '3', '4', '10'],
    ['2026-10-01', '2026-10-02', 'resolution', '4', '2', '15', '20'],
  ].map(row => row.map(cell => `"${cell}"`).join(',')).join('\r\n') + '\r\n'

  const visitor = await pageFor()
  await visitor.goto(origin + dashboard + dates)
  assert.equal(new URL(visitor.url()).pathname, '/signin')
  const invalid = ['?from=2026-02-30&to=2026-10-02', '?from=2026-10-02&to=2026-10-01', '?from=2026-10-01', dates + '&from=2026-10-01', dates + '&board=finance']
  for (const path of [api, api + '.csv']) {
    for (const headers of [{}, requester]) await send(path + dates, undefined, headers, 'GET', 401)
    for (const query of invalid) await send(path + query, undefined, operator, 'GET', 400)
  }
  const csv = await send(api + '.csv' + dates, undefined, operator)
  assert.equal(csv.headers.get('cache-control'), 'private, no-store')
  assert.equal(csv.headers.get('content-type'), 'text/csv; charset=utf-8')
  assert.equal(await csv.text(), expectedCsv)
  await send(dashboard + '/unknown', undefined, { ...operator, Accept: 'text/html' }, 'GET', 404)

  const page = await pageFor({ cookie: operator.Cookie })
  for (const width of [1440, 390]) {
    await page.setViewportSize({ width, height: width === 390 ? 844 : 900 })
    await page.goto(origin + '/app/overview', { waitUntil: 'networkidle' })
    if (width === 390) await page.getByText('Menu', { exact: true }).click()
    await page.getByRole('link', { name: 'Reports', exact: true }).click()
    await page.getByRole('heading', { name: 'Response and resolution', exact: true }).waitFor()
    const form = page.getByRole('form', { name: 'Request creation dates' })
    await form.getByLabel('Start date').fill('2026-10-01')
    await form.getByLabel('End date').fill('2026-10-02')
    await form.getByRole('button', { name: 'Apply dates' }).click()
    await page.getByText('4 requests created in this date range', { exact: true }).waitFor()
    for (const [title, count, values] of [
      ['Time to first public response', 3, ['4 seconds', '10 seconds']],
      ['Time to resolution', 2, ['15 seconds', '20 seconds']],
    ]) {
      const card = page.getByRole('region', { name: title })
      assert.deepEqual(await card.locator('dd').allTextContents(), values)
      await card.getByText(`${count} requests measured`, { exact: true }).waitFor()
    }
    const downloaded = page.waitForEvent('download')
    await form.getByRole('link', { name: 'Download CSV' }).click()
    const download = await downloaded
    assert.equal(download.suggestedFilename(), 'penny-response-resolution.csv')
    assert.equal(await readFile(await download.path(), 'utf8'), expectedCsv)
    await capture(page, 'timing-results')
  }

  await page.goto(origin + dashboard + '?from=2026-10-04&to=2026-10-04')
  assert.equal(await page.getByText('No data', { exact: true }).count(), 4)
  await page.getByText('0 requests created in this date range', { exact: true }).waitFor()

  const mapped = await request('Finance feedback mapped after delivery', '2026-10-04T09:00:00.000Z')
  const mappedDates = '?from=2026-10-04&to=2026-10-04'
  await approve(shipped.id, mapped.id)
  await db.prepare('UPDATE roadmap_request_mappings SET approved_at=? WHERE request_id=?').bind(at(mapped, 6), mapped.id).run()
  assert.equal((await json(`/api/public/requests/${mapped.slug}`)).status, 'shipped')
  const firstResolution = { count: 1, medianSeconds: 6, p90Seconds: 6 }
  assert.deepEqual((await json(api + mappedDates, undefined, operator)).resolution, firstResolution)

  // Reopening and replacing the mapping leaves the original approval in history.
  const reopen = await move('in_progress')
  await db.prepare('UPDATE roadmap_transitions SET created_at=? WHERE id=?').bind(at(mapped, 12), reopen.transitionId).run()
  assert.equal((await json(`/api/public/requests/${mapped.slug}`)).status, 'in_progress')
  assert.deepEqual((await json(api + mappedDates, undefined, operator)).resolution, firstResolution)
  await approve(shipped.id, mapped.id)
  assert.equal((await json(`/api/public/requests/${mapped.slug}`)).status, 'in_progress')
  const mappedReport = await json(api + mappedDates, undefined, operator)
  assert.deepEqual(mappedReport.resolution, firstResolution)
  assert.deepEqual(mappedReport.response, { count: 0, medianSeconds: null, p90Seconds: null })
  const mappedCsv = await send(api + '.csv' + mappedDates, undefined, operator)
  assert.ok((await mappedCsv.text()).endsWith('"2026-10-04","2026-10-04","resolution","1","1","6","6"\r\n'))
  await page.goto(origin + dashboard + mappedDates)
  assert.deepEqual(await page.getByRole('region', { name: 'Time to resolution' }).locator('dd').allTextContents(), ['6 seconds', '6 seconds'])

  await send('/api/auth/sign-out', {}, operator, 'POST', 204)
  for (const path of [api, api + '.csv']) await send(path + dates, undefined, operator, 'GET', 401)
})
