import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { chromium, expect } from '@playwright/test'
import { startBrowserRuntime } from './base-runtime.mjs'
import { browserOptions } from './browser-options.mjs'
import { finishFirstRun } from './local-signin.mjs'

const axe = await readFile(new URL('../../node_modules/axe-core/axe.min.js', import.meta.url), 'utf8')
const browser = await chromium.launch(browserOptions())

async function checkPage(page, width) {
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), width)
  await page.evaluate(axe)
  const violations = await page.evaluate(async () => (await window.axe.run()).violations
    .filter(issue => ['serious', 'critical'].includes(issue.impact))
    .map(issue => ({ id: issue.id, targets: issue.nodes.map(node => node.target) })))
  assert.deepEqual(violations, [])
}

async function post(context, origin, path, data, status = 201) {
  const response = await context.request.post(origin + path, { data, headers: { Origin: origin }, maxRedirects: 0 })
  assert.equal(response.status(), status, path)
  return response
}

async function saveView(page, name, visibility) {
  const views = page.getByRole('region', { name: 'Saved views' })
  const form = views.getByRole('form', { name: 'Save current view', includeHidden: true })
  await expect(form.getByLabel('View name')).toBeEnabled()
  const disclosure = views.locator('details').filter({ hasText: 'Save current view' })
  if (!await disclosure.evaluate(details => details.open)) await disclosure.locator('summary').click()
  await expect(form).toBeVisible()
  await form.getByLabel('View name').fill(name)
  await expect(form.getByLabel('Visibility')).toHaveValue('private')
  if (visibility === 'shared') await form.getByLabel('Visibility').selectOption('shared')
  await form.getByRole('button', { name: 'Save view', exact: true }).click()
  const link = views.getByRole('link', { name: name + ' · ' + visibility, exact: true })
  await expect(link).toHaveAttribute('aria-current', 'page')
  return link.getAttribute('href')
}

function listFilters(page) {
  return page.locator('form').filter({ has: page.getByRole('button', { name: 'Apply filters', exact: true }) })
}

async function assertOrder(records, expected) {
  await expect.poll(() => records.evaluateAll(rows => rows.map(row => row.id))).toEqual(expected)
}

async function seedQueues(owner, origin) {
  await post(owner, origin, '/api/operator/boards', { slug: 'saved-views', name: 'View examples', visibility: 'public' })
  const evidence = []
  for (const [wording, observedAt] of [
    ['Saved view evidence from the newest interview', '2026-10-15T16:00:00Z'],
    ['Saved view evidence from the oldest interview', '2026-10-14T16:00:00Z'],
    ['A separate customer interview', '2026-10-13T16:00:00Z'],
  ]) {
    const response = await post(owner, origin, '/api/operator/evidence', { sourceType: 'interview', wording, observedAt })
    evidence.push(await response.json())
  }
  const requests = []
  for (const title of ['Saved view A request', 'Saved view Z request', 'Unrelated request']) {
    const response = await post(owner, origin, '/api/operator/requests', {
      title, description: 'Details from the customer feedback fixture.', boardSlug: 'saved-views',
    })
    requests.push(await response.json())
  }
  return [
    { path: '/app/feedback', selector: 'section[id^="evidence-"]', ordered: evidence.slice(0, 2).map(row => `evidence-${row.id}`), item: evidence[0].id, sort: 'observed', api: '/api/operator/evidence', entity: 'evidence' },
    { path: '/app/moderation', selector: 'article[id^="request-"]', ordered: requests.slice(0, 2).map(row => `request-${row.slug}`), item: requests[0].id, sort: 'name', api: '/api/operator/moderation', entity: 'requests' },
  ]
}

async function proveQueue(ownerPage, peerPage, origin, queue, width) {
  const { path, selector, ordered, sort, api, entity } = queue
  const queueDocument = await ownerPage.goto(origin + path)
  assert.match(queueDocument.headers()['cache-control'] ?? '', /\bno-store\b/)
  await expect(ownerPage.getByRole('navigation', { name: 'List pages' })).toContainText('3 results')
  const filters = listFilters(ownerPage)
  await filters.getByLabel('Search', { exact: true }).fill('Saved view')
  await filters.getByLabel('Sort').selectOption(sort)
  await filters.getByRole('button', { name: 'Apply filters', exact: true }).click()
  await assertOrder(ownerPage.locator(selector), ordered)
  await expect(ownerPage.getByRole('navigation', { name: 'List pages' })).toContainText('2 results')

  const sharedName = `Review together on ${entity}`
  const sharedLink = await saveView(ownerPage, sharedName, 'shared')
  const privateName = `Personal follow-up on ${entity}`
  await filters.getByLabel('Search', { exact: true }).fill(entity === 'evidence' ? 'separate' : 'unrelated')
  await filters.getByRole('button', { name: 'Apply filters', exact: true }).click()
  await expect(ownerPage.getByRole('navigation', { name: 'List pages' })).toContainText('1 result')
  const privateLink = await saveView(ownerPage, privateName, 'private')
  await ownerPage.reload()
  await expect(ownerPage.getByRole('region', { name: 'Saved views' })).toContainText(privateName)
  await expect(ownerPage.getByRole('navigation', { name: 'List pages' })).toContainText('1 result')

  await peerPage.goto(origin + sharedLink)
  const peerViews = peerPage.getByRole('region', { name: 'Saved views' })
  await expect(peerViews.getByRole('link', { name: sharedName + ' · shared' })).toHaveAttribute('aria-current', 'page')
  await expect(peerViews).not.toContainText(privateName)
  await expect(listFilters(peerPage).getByLabel('Search', { exact: true })).toHaveValue('Saved view')
  await expect(listFilters(peerPage).getByLabel('Sort')).toHaveValue(sort)
  await assertOrder(peerPage.locator(selector), ordered)
  await checkPage(peerPage, width)

  const forbidden = await peerPage.goto(origin + privateLink)
  await expect(peerViews.getByRole('alert')).toContainText('Saved view unavailable')
  await expect(peerPage.locator(selector)).toHaveCount(0)
  assert.ok(!(await forbidden.text()).includes(privateName))
  const refused = await peerPage.request.get(origin + api + new URL(privateLink, origin).search)
  assert.equal(refused.status(), 404)
  assert.deepEqual(await refused.json(), { error: 'not_found' })

  await peerViews.getByRole('link', { name: sharedName + ' · shared' }).click()
  await assertOrder(peerPage.locator(selector), ordered)

  await ownerPage.goto(origin + path + '?item=' + encodeURIComponent(queue.item))
  await assertOrder(ownerPage.locator(selector), ordered.slice(0, 1))
  const focusedLink = await saveView(ownerPage, `Focused ${entity}`, 'private')
  await ownerPage.goto(origin + focusedLink)
  await assertOrder(ownerPage.locator(selector), ordered.slice(0, 1))

  const invalid = await peerPage.goto(origin + path + '?view=invalid')
  assert.equal(invalid.status(), 400)
}

try {
  for (const width of [1440, 390]) {
    const runtime = await startBrowserRuntime()
    const { origin } = runtime
    const viewport = { width, height: width === 1440 ? 900 : 844 }
    const owner = await browser.newContext({ viewport })
    const peer = await browser.newContext({ viewport })
    try {
      await post(owner, origin, '/auth/bootstrap', {
        token: 'synthetic-base-browser-setup-token-12345', displayName: 'Owner', returnTo: '/app',
      }, 303)
      const ownerPage = await owner.newPage()
      await ownerPage.goto(origin + '/setup')
      assert.ok(await finishFirstRun(ownerPage, () => Promise.resolve()))

      const email = 'saved-views-peer@example.test'
      await post(owner, origin, '/api/operator/settings/operators', { email }, 202)
      const invite = runtime.outbox.findLast(message => message.email === email)
      await post(peer, origin, '/auth/confirm', { token: new URL(invite.url).searchParams.get('token') }, 303)
      const peerPage = await peer.newPage()
      for (const queue of await seedQueues(owner, origin)) await proveQueue(ownerPage, peerPage, origin, queue, width)
    } finally {
      await Promise.all([owner.close(), peer.close()])
      await runtime.close()
    }
  }
  console.log('OPS-006 shared and private views passed on both queues at 1440px and 390px.')
} finally {
  await browser.close()
}
