import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { chromium, expect } from '@playwright/test'
import { startBrowserRuntime } from './base-runtime.mjs'
import { browserOptions } from './browser-options.mjs'
import { finishFirstRun } from './local-signin.mjs'

const setupProof = crypto.randomUUID()
const runtime = await startBrowserRuntime({ bindings: { SETUP_TOKEN: setupProof } })
let browser
try {
  const { origin } = runtime
  const bootstrap = await fetch(origin + '/auth/bootstrap', {
    method: 'POST', redirect: 'manual', headers: { Origin: origin, 'Content-Type': 'application/json' },
    body: JSON.stringify({ token: setupProof, displayName: 'Owner', returnTo: '/setup' }),
  })
  assert.equal(bootstrap.status, 303)
  const pair = bootstrap.headers.get('set-cookie').split(';')[0]
  const split = pair.indexOf('=')
  browser = await chromium.launch(browserOptions())
  const axe = await readFile(new URL('../../node_modules/axe-core/axe.min.js', import.meta.url), 'utf8')
  const requests = []
  for (const width of [1440, 390]) {
    const context = await browser.newContext({ viewport: { width, height: width === 390 ? 844 : 900 } })
    try {
      await context.addCookies([{ name: pair.slice(0, split), value: pair.slice(split + 1), url: origin, httpOnly: true }])
      const page = await context.newPage()
      const read = path => page.request.get(origin + path)
      const post = (path, data) => page.request.post(origin + path, { headers: { Origin: origin }, data })
      if (!requests.length) {
        await page.goto(origin + '/setup')
        assert.equal(await finishFirstRun(page, async () => {}), true)
        assert.equal((await post('/api/operator/boards', { slug: 'finance', name: 'Finance', visibility: 'public' })).status(), 201)
        for (const title of ['Ledger reconciliation export scheduler', 'Ledger reconciliation export', 'Ledger reconciliation alerts', 'Ledger filters']) {
          const response = await post('/api/operator/requests', { title, description: 'Proposed capability', boardSlug: 'finance' })
          assert.equal(response.status(), 201)
          requests.push({ title, ...await response.json() })
        }
        assert.equal((await post(`/api/operator/requests/${requests[1].slug}/moderate`, { verdict: 'approved' })).status(), 200)
      }
      const publicPath = '/api/public/requests/' + requests[1].slug
      const publicRequest = () => fetch(origin + publicPath)
      const published = await publicRequest()
      assert.equal(published.status, 200)
      const before = await published.json()

      await page.goto(origin + '/app/feedback')
      const recorder = page.getByRole('form', { name: 'New evidence', exact: true })
      await recorder.getByLabel('Source', { exact: true }).selectOption('interview')
      await recorder.getByLabel('Original wording', { exact: true }).fill('Ledger reconciliation export scheduler. Confidential interview excerpt.')
      await recorder.getByLabel('Observed time', { exact: true }).fill('2026-10-08T09:15')
      const [capture] = await Promise.all([
        page.waitForResponse(r => new URL(r.url()).pathname === '/api/operator/evidence' && r.request().method() === 'POST'),
        recorder.getByRole('button', { name: 'Record evidence', exact: true }).click(),
      ])
      assert.equal(capture.status(), 201)
      const { id } = await capture.json()
      const card = page.locator(`#evidence-${id}`)
      const section = card.getByRole('region', { name: 'Suggested request links' })
      const rows = section.getByRole('form')
      const path = `/api/operator/evidence/${id}/request-suggestions`
      const links = () => read(`/api/operator/evidence/${id}/links`).then(r => r.json())
      const choose = async (title, action) => {
        const button = section.getByRole('form', { name: title, exact: true }).getByRole('button', { name: action, exact: true })
        await expect(button).toBeEnabled()
        const [response] = await Promise.all([
          page.waitForResponse(r => new URL(r.url()).pathname === path && r.request().method() === 'POST'),
          button.press('Enter'),
        ])
        assert.equal(response.status(), 200)
        await expect(section.getByRole('form', { name: title, exact: true })).toHaveCount(0)
      }
      await expect(rows).toHaveCount(3)
      assert.deepEqual(await rows.evaluateAll(forms => forms.map(form => form.getAttribute('aria-label'))), requests.slice(0, 3).map(request => request.title))
      await expect(rows.first()).toContainText('ledger, reconciliation, export, scheduler')
      assert.deepEqual(await links(), [])
      await page.evaluate(axe)
      assert.deepEqual(await page.evaluate(async () => (await window.axe.run(document)).violations.filter(v => ['serious', 'critical'].includes(v.impact))), [])
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true)

      await choose(requests[0].title, 'Dismiss')
      assert.deepEqual(await links(), [])
      await page.reload()
      await expect(rows).toHaveCount(3)
      await expect(section.getByRole('form', { name: requests[0].title, exact: true })).toHaveCount(0)
      await expect(section.getByRole('form', { name: requests[3].title, exact: true })).toBeVisible()
      await choose(requests[1].title, 'Link')
      await page.reload()
      await expect(rows).toHaveCount(2)
      assert.deepEqual(await links(), [{ target: 'request', targetId: requests[1].id, label: requests[1].title, stance: 'supporting' }])
      assert.deepEqual(await (await publicRequest()).json(), before)
      const signedOut = await fetch(origin + path)
      assert.equal(signedOut.status, 401)
      assert.ok(!(await signedOut.text()).includes('Confidential interview excerpt'))
      console.log(`AI-002 inbox suggestion review passed at ${width}px`)
    } finally { await context.close() }
  }
} finally {
  await browser?.close()
  await runtime.close()
}
