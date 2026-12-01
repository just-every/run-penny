import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { chromium, expect } from '@playwright/test'
import { createHostExample } from '../../examples/host-identity/server.mjs'
import { browserOptions } from './browser-options.mjs'
import { requesterAuth } from './requester-auth.mjs'

const axe = await readFile(new URL('../../node_modules/axe-core/axe.min.js', import.meta.url), 'utf8')
const secret = randomBytes(32).toString('hex'), password = randomBytes(16).toString('hex')
const prompt = 'Would you use scheduled exports?'
const board = 'conditional-forms'
const browser = await chromium.launch(browserOptions())
let runtime, host
const errors = [], responses = []
const watch = page => page.on('pageerror', error => errors.push(error.message))

async function checkLayout(document) {
 assert.equal(await document.evaluate(() => Math.max(document.documentElement.scrollWidth, document.body.scrollWidth) > innerWidth), false)
 await document.evaluate(axe)
 const violations = await document.evaluate(async () => (await window.axe.run(document)).violations
  .filter(item => ['serious', 'critical'].includes(item.impact)).map(item => item.id))
 assert.deepEqual(violations, [])
}

async function submit(document, page, origin, surface, width) {
 const label = `${surface} feedback at ${width}`, original = `Private workaround from ${surface} at ${width}`
 await document.getByLabel('Title', { exact: true }).fill(label)
 await document.getByLabel('Problem description', { exact: true }).fill('An approved public description can describe monthly exports.')
 await document.locator('select[name=board]').selectOption(board)
 const conditional = document.getByLabel('Which workaround did you try? (required)', { exact: true })
 const selection = document.getByLabel(/^Which workflow\?/)
 const send = document.getByRole('button', { name: 'Send for review', exact: true })
 await expect(conditional).toHaveCount(0)
 await selection.selectOption('Exports')
 await expect(conditional).toBeVisible()
 await send.click()
 assert.equal(await conditional.evaluate(input => input.validity.valueMissing), true)
 await expect(document.getByRole('heading', { name: 'Feedback is awaiting review' })).toHaveCount(0)
 await conditional.fill('Hide this previously entered text')
 await selection.selectOption('Other')
 await expect(conditional).toHaveCount(0)
 await selection.selectOption('Exports')
 await expect(conditional).toHaveValue('')
 await conditional.fill(original)
 await checkLayout(document)
 const saved = page.waitForResponse(response => response.url() === origin + '/api/public/requests' && response.request().method() === 'POST')
 await send.click()
 const response = await saved
 assert.equal(response.status(), 201, await response.text())
 const { slug } = await response.json()
 await expect(document.getByRole('heading', { name: 'Feedback is awaiting review' })).toBeVisible()
 responses.push({ surface, width, slug, original })
 return slug
}

try {
 const harness = await requesterAuth(browser)
 runtime = harness.runtime
 await runtime.configure({ PORTAL_IDENTITY_SECRET: secret })
 const { origin, api } = harness
 host = createHostExample({ appOrigin: origin, secret, password, user: {
  email: 'forms-host@example.test', displayName: 'Embedded customer', accountId: 'forms-host-account', accountName: 'Forms host account',
 } })
 await new Promise((ready, reject) => { host.once('error', reject); host.listen(0, '127.0.0.1', ready) })
 const hostOrigin = `http://127.0.0.1:${host.address().port}`
 const owner = await harness.operator(1440)
 watch(owner.page)
 await api('/api/operator/settings/frames', { publicOriginAllowlist: [hostOrigin] }, owner.page.request, 'PUT')
 await api('/api/operator/boards', { name: 'Conditional feedback', slug: board, visibility: 'public', moderationMode: 'hold' }, owner.page.request)
 await harness.explicitConsentBoard(board, owner.page.request)
 await owner.page.goto(origin + '/app/settings')
 const boardCard = owner.page.locator('div').filter({ has: owner.page.getByText(`URL name: ${board}`, { exact: false }) }).filter({
  has: owner.page.getByRole('button', { name: 'Save board', exact: true }),
 }).last()
 const form = boardCard.locator('details').filter({ has: owner.page.getByText('Submission form', { exact: true }) })
 await form.locator('summary').click()
 const add = form.getByRole('button', { name: 'Add question' })
 await add.click()
 const first = form.getByRole('group', { name: 'Question 1', exact: true })
 await first.getByLabel('Question text').fill('Which workflow?')
 await first.getByLabel('Answer type').selectOption('single')
 await first.getByLabel('Choices (one per line)').fill('Exports\nOther')
 await first.getByLabel('Required when shown').check()
 await add.click()
 const second = form.getByRole('group', { name: 'Question 2', exact: true })
 await second.getByLabel('Question text').fill('Which workaround did you try?')
 await second.getByLabel('Required when shown').check()
 await second.getByLabel('Show this question').selectOption({ label: 'When answered: Which workflow?' })
 await second.getByLabel('Matching answer').selectOption('Exports')
 await form.getByRole('button', { name: 'Save submission form' }).click()
 await form.getByText('Submission form saved.', { exact: true }).waitFor()

 for (const width of [1440, 390]) {
  const standalone = await harness.requester(width, `forms-standalone-${width}@example.test`)
  const viewport = { width, height: width === 390 ? 844 : 900 }
  await standalone.page.setViewportSize(viewport)
  const embedded = await browser.newContext({ viewport,
   extraHTTPHeaders: { 'CF-Connecting-IP': width === 390 ? '192.0.2.80' : '192.0.2.81' } })
  try {
   const top = await embedded.newPage()
   watch(top); watch(standalone.page)
   assert.equal((await top.goto(hostOrigin)).status(), 200)
   await top.getByLabel('Host password').fill(password)
   await top.getByRole('button', { name: 'Sign in to host', exact: true }).click()
   const frame = top.frameLocator('iframe[data-penny]')
   await frame.getByText('Verified as Embedded customer.', { exact: false }).waitFor()
   const iframe = top.frames().find(page => page.url().startsWith(origin))
   const slug = await submit(iframe, top, origin, 'embedded', width)
   await standalone.page.goto(origin + '/portal/feedback/new')
   await submit(standalone.page, standalone.page, origin, 'standalone', width)

   await api(`/api/operator/moderation/${slug}`, {
    verdict: 'approved', title: `Approved embedded feedback ${width}`, description: 'Public description of scheduled exports.',
    boardSlug: board, displayName: 'Reviewed customer',
   }, owner.page.request)
   if (width === 390) {
    const auth = await (await api('/api/auth/session', undefined, owner.page.request)).json()
    const segment = await (await api('/api/operator/segments', { name: 'Owner accounts',
     rule: { attribute: 'internalOwnerId', operator: 'equals', value: auth.operator.id } }, owner.page.request)).json()
    const accountId = await runtime.db.prepare('SELECT id FROM accounts WHERE name=?').bind('Forms host account').first('id')
    await api(`/api/operator/accounts/${accountId}`, { name: 'Forms host account', internalOwnerId: auth.operator.id }, owner.page.request, 'PATCH')
    await owner.page.goto(origin + '/app/moderation')
    const card = owner.page.locator(`#request-${slug}`)
    await card.getByText('Submission answers and polls', { exact: true }).click()
    await card.getByLabel('Poll question').fill(prompt)
    await card.getByLabel('Poll choices (one per line)').fill('Yes\nLater')
    await card.getByRole('button', { name: 'Open poll' }).click()
    await card.getByText('Poll opened.', { exact: true }).waitFor()
    await card.getByText('Private workaround from embedded at 390', { exact: true }).waitFor()

    await standalone.page.evaluate(() => localStorage.removeItem('penny_requester_session'))
    await standalone.page.goto(origin + `/portal/feedback/${slug}`)
    await standalone.page.getByLabel(prompt).selectOption({ label: 'Later' })
    const held = standalone.page.waitForResponse(response =>
     response.url() === origin + `/api/public/requests/${slug}/poll` && response.request().method() === 'POST')
    await standalone.page.getByRole('button', { name: 'Send poll response' }).click()
    assert.equal((await held).status(), 202)
    await standalone.page.waitForURL(origin + '/portal/feedback/new')
    const sendLink = standalone.page.getByRole('button', { name: 'Send verification link', exact: true })
    await expect(sendLink).toBeEnabled()
    await standalone.page.getByLabel('Display name', { exact: true }).fill('New poll respondent')
    const email = 'forms-poll-guest@example.test'
    await standalone.page.getByLabel('Email', { exact: true }).fill(email)
    await sendLink.click()
    await standalone.page.getByText('Check your email for a verification link; it expires after 30 minutes.', { exact: true }).waitFor()
    await card.getByRole('button', { name: 'Refresh responses' }).click()
    await card.getByText('Open · 0 responses', { exact: true }).waitFor()
    const verification = runtime.outbox.findLast(message => message.email === email)
    assert.ok(verification)
    await standalone.page.goto(verification.url)
    await standalone.page.getByRole('button', { name: 'Verify email', exact: true }).click()
    await standalone.page.getByRole('link', { name: 'Back to the feedback you were reading', exact: true }).click()
    await standalone.page.waitForURL(origin + `/portal/feedback/${slug}`)
    await expect(standalone.page.getByLabel(prompt)).toBeVisible()
    await expect(standalone.page.getByText('Private workaround from embedded at 390', { exact: true })).toHaveCount(0)
    await expect(standalone.page.getByText('Open · 1 response', { exact: true })).toHaveCount(0)
    await card.getByLabel('Report segment').selectOption(segment.id)
    await card.getByText('Open · 0 responses', { exact: true }).waitFor()
    await card.getByLabel('Report segment').selectOption('')
    await card.getByText('Open · 1 response', { exact: true }).waitFor()
    assert.deepEqual(await (await api(`/api/public/requests/${slug}/poll`)).json(), {
     poll: { id: (await (await api(`/api/operator/requests/${slug}/polls`, undefined, owner.page.request)).json()).polls[0].id, prompt, choices: ['Yes', 'Later'] },
    })
   }
  } finally { await embedded.close(); await standalone.context.close() }
 }
 assert.deepEqual(responses.map(({ surface, width }) => [surface, width]), [
  ['embedded', 1440], ['standalone', 1440], ['embedded', 390], ['standalone', 390],
 ])
 for (const { slug, original } of responses) {
  const report = await (await api(`/api/operator/requests/${slug}/polls`, undefined, owner.page.request)).json()
  assert.ok(report.submissions.some(row => row.answers.some(answer => answer.value === original)))
 }
 await owner.context.close()
 assert.deepEqual(errors, [])
 harness.assertNoRateLimits()
 harness.assertNoBrowserDiagnostics()
 console.log('CAP-018 browser: both widths, standalone and allowed iframe, conditional validation, private reporting and axe/layout passed')
} finally {
 await browser.close()
 if (host?.listening) {
  host.closeAllConnections()
  await new Promise(done => host.close(done))
 }
 await runtime?.close()
}
