import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { chromium, expect } from '@playwright/test'
import { startBrowserRuntime } from './base-runtime.mjs'
import { browserOptions } from './browser-options.mjs'
import { finishFirstRun } from './local-signin.mjs'

const axe = await readFile(new URL('../../node_modules/axe-core/axe.min.js', import.meta.url), 'utf8')
async function audit(page) {
 assert.equal(await page.evaluate(() => Math.max(document.body.scrollWidth, document.documentElement.scrollWidth) > innerWidth), false)
 await page.evaluate(axe)
 assert.deepEqual(await page.evaluate(async () => (await window.axe.run(document)).violations.filter(v => ['serious', 'critical'].includes(v.impact))), [])
}
const browser = await chromium.launch(browserOptions())
try {
 for (const width of [1440, 390]) {
  const runtime = await startBrowserRuntime()
  let context
  try {
   const { origin } = runtime
   const bootstrap = await fetch(`${origin}/auth/bootstrap`, {
    method: 'POST', redirect: 'manual', headers: { Origin: origin, 'Content-Type': 'application/json' },
    body: JSON.stringify({ token: 'synthetic-base-browser-setup-token-12345', displayName: 'Maya Patel', returnTo: '/app' }),
   })
   assert.equal(bootstrap.status, 303)
   const [name, value] = bootstrap.headers.get('set-cookie').split(';')[0].split('=')
   context = await browser.newContext({ viewport: { width, height: width === 390 ? 844 : 900 } })
   await context.addCookies([{ name, value, url: origin }])
   const page = await context.newPage(), errors = []
   page.on('pageerror', error => errors.push(error.message))
   const write = async (path, data) => {
    const response = await context.request.post(`${origin}${path}`, { headers: { Origin: origin }, data })
    assert.equal(response.status(), 201, `${path}: ${await response.text()}`)
    return response.json()
   }
   await page.goto(`${origin}/setup`)
   await finishFirstRun(page, audit)
   await write('/api/operator/boards', { slug: 'finance', name: 'Finance', visibility: 'public' })
   await write('/api/operator/catalog/tags', { name: 'Finance follow-up' })
   const capture = wording => write('/api/operator/evidence', {
    sourceType: 'interview', boardSlug: 'finance', wording, observedAt: new Date().toISOString(),
   })
   const prior = await capture('Customers need a monthly export')
   await page.goto(`${origin}/app/settings`)
   const editor = page.locator('#settings-feedback-routing')
   await editor.locator('form').waitFor({ state: 'attached' })
   await editor.locator('summary').focus()
   await page.keyboard.press('Enter')
   const add = editor.getByRole('button', { name: 'Add rule' })
   const preview = editor.getByRole('button', { name: 'Preview rules' })
   const save = editor.getByRole('button', { name: 'Save rules' })
   await add.click()
   const first = editor.getByRole('group', { name: 'Rule 1' })
   const second = editor.getByRole('group', { name: 'Rule 2' })
   await first.getByLabel('Source').selectOption({ label: 'Interview' })
   await first.getByLabel('Board').selectOption({ label: 'Finance' })
   await first.getByLabel('Wording contains').fill('monthly export')
   assert.deepEqual(await first.getByLabel('Action').locator('option').allTextContents(), ['Assign owner', 'Add private tag'])
   await first.getByLabel('Action').selectOption('tag')
   await first.getByRole('combobox', { name: 'Private tag', exact: true }).selectOption({ label: 'Finance follow-up' })
   await add.click()
   await second.getByLabel('Wording contains').fill('weekly export')
   await second.getByRole('combobox', { name: 'Owner', exact: true }).selectOption({ label: 'Maya Patel' })
   await second.getByRole('button', { name: 'Move up' }).click()
   await expect(first.getByLabel('Wording contains')).toHaveValue('weekly export')
   await expect(save).toBeDisabled()
   await preview.click()
   const results = editor.getByRole('region', { name: 'Routing preview' })
   await expect(results.getByRole('link', { name: 'Customers need a monthly export' })).toHaveAttribute('href', `/app/feedback?item=${prior.id}`)
   await expect(results.getByText('Add private tag: Finance follow-up', { exact: true })).toBeVisible()
   await expect(save).toBeEnabled()
   await second.getByLabel('Wording contains').fill('annual export')
   await expect(save).toBeDisabled()
   await preview.click()
   await expect(results.getByText('No matching actions.', { exact: false })).toBeVisible()
   await second.getByLabel('Wording contains').fill('monthly export')
   await preview.click()
   await expect(save).toBeEnabled()
   await audit(page)
   await save.click()
   await expect(editor.getByRole('status').filter({ hasText: 'Routing rules saved.' })).toBeVisible()
   const matched = await capture('Please add a monthly export')
   const unmatched = await capture('Please add a daily summary')
   const assignments = await runtime.db.prepare('SELECT evidence_id FROM evidence_tag_assignments').all()
   assert.deepEqual(assignments.results, [{ evidence_id: matched.id }], `Preview and unmatched capture ${unmatched.id} leave tags alone`)
   await page.reload()
   await editor.locator('form').waitFor({ state: 'attached' })
   await editor.locator('summary').click()
   await expect(first.getByLabel('Wording contains')).toHaveValue('weekly export')
   await expect(second.getByLabel('Wording contains')).toHaveValue('monthly export')
   assert.deepEqual(errors, [])
   console.log(`Feedback routing passed at ${width}px`)
  } finally {
   await context?.close()
   await runtime.close()
  }
 }
} finally {
 await browser.close()
}
