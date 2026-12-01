import assert from 'node:assert/strict'
import { expect } from '@playwright/test'

export async function proveEvidenceSuggestions(page, runtime, audit) {
 const { origin } = runtime
 const requests = []
 const read = path => page.request.get(origin + path)
 const post = (path, data) => page.request.post(origin + path, { headers: { Origin: origin }, data })
 for (const title of ['Ledger reconciliation export scheduler', 'Ledger reconciliation export', 'Ledger reconciliation alerts', 'Ledger filters']) {
  const response = await post('/api/operator/requests', { title, description: 'Proposed capability', boardSlug: 'finance' })
  assert.equal(response.status(), 201)
  requests.push({ title, ...await response.json() })
 }
 assert.equal((await post(`/api/operator/moderation/${requests[1].slug}`, {
   verdict: 'approved', title: requests[1].title, description: 'Proposed capability', boardSlug: 'finance', displayName: 'Maya',
 })).status(), 200)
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
 await audit(page, 'evidence-request-suggestions', section)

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
}
