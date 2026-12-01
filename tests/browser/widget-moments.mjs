import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {readFile} from 'node:fs/promises'
import {createServer} from 'node:http'
import {once} from 'node:events'
import {chromium, expect} from '@playwright/test'
import {startBrowserRuntime} from './base-runtime.mjs'
import {browserOptions} from './browser-options.mjs'

const fixture = await readFile(new URL('./widget-host.html', import.meta.url))
const widget = await readFile(new URL('../../integrations/widget/index.js', import.meta.url))
const axe = await readFile(new URL('../../node_modules/axe-core/axe.min.js', import.meta.url), 'utf8')
const host = createServer((request, response) => {
  const script = request.url === '/widget.js'
  response.writeHead(200, {
    'Content-Type': script ? 'text/javascript' : 'text/html',
    'Content-Security-Policy': `default-src 'none'; script-src 'self' 'nonce-widget-fixture'; frame-src ${runtime.origin}`,
  })
  response.end(script ? widget : fixture)
})
const setupToken = randomUUID()
const runtime = await startBrowserRuntime({bindings: {SETUP_TOKEN: setupToken}})
const promptPath = '/api/integrations/widget/prompt'

async function claimOwner(origin, companyName) {
  const boot = await fetch(origin + '/auth/bootstrap', {
    method: 'POST', redirect: 'manual',
    headers: {Origin: origin, 'Content-Type': 'application/json'},
    body: JSON.stringify({token: setupToken, displayName: 'Widget owner'}),
  })
  assert.equal(boot.status, 303)
  const [cookie] = boot.headers.get('set-cookie').split(';')
  const finish = await fetch(origin + '/setup', {
    method: 'POST', redirect: 'manual',
    headers: {Origin: origin, Cookie: cookie, 'Content-Type': 'application/x-www-form-urlencoded'},
    body: new URLSearchParams({
      confirm: 'yes', companyName, postalAddress: '14 Market Street, Boston MA 02110',
      timezone: 'UTC', quietEnabled: 'yes', quietStart: '20', quietEnd: '8',
    }),
  })
  assert.equal(finish.status, 303)
  const configure = publicOriginAllowlist => fetch(origin + '/api/operator/settings/frames', {
    method: 'PUT', headers: {Origin: origin, Cookie: cookie, 'Content-Type': 'application/json'},
    body: JSON.stringify({publicOriginAllowlist}),
  })
  return {cookie, configure}
}

let browser
try {
  host.listen(0, '127.0.0.1')
  await once(host, 'listening')
  const {origin} = runtime
  const hostOrigin = `http://localhost:${host.address().port}`
  const fixtureUrl = `${hostOrigin}/?penny=${encodeURIComponent(origin)}&query=host-private-search-term`
  const cancellationUrl = `${origin}${promptPath}?moment=cancellation`
  const {cookie, configure} = await claimOwner(origin, 'Harbor Analytics')
  const frameHeaders = {Referer: hostOrigin + '/', 'Sec-Fetch-Dest': 'iframe'}
  assert.equal((await fetch(cancellationUrl, {headers: frameHeaders})).status, 403)
  assert.equal((await configure([hostOrigin])).status, 200)
  assert.equal((await fetch(cancellationUrl, {headers: {...frameHeaders, Referer: 'https://other.example/'}})).status, 403)
  assert.equal((await fetch(origin + promptPath + '?moment=unknown', {headers: frameHeaders})).status, 404)

  browser = await chromium.launch(browserOptions())
  const cases = [
    {button: 'Cancel subscription', question: 'What led you to cancel?', label: 'Widget · Cancellation', answer: 'Our billing team needs invoices in Canadian dollars.'},
    {button: 'Run search', question: 'What were you hoping to find?', label: 'Widget · Failed search', answer: 'I was trying to find the original invoice for last March.'},
  ]

  for (const width of [1440, 390]) {
    const context = await browser.newContext({viewport: {width, height: 844}})
    try {
      const page = await context.newPage(), requests = [], errors = []
      page.setDefaultTimeout(10000)
      page.on('request', request => {
        if (new URL(request.url()).origin === origin) requests.push(request)
      })
      page.on('pageerror', error => errors.push(error.message))
      await page.goto(fixtureUrl, {waitUntil: 'networkidle'})
      const cancel = page.getByRole('button', {name: cases[0].button})
      await expect(cancel).toBeEnabled()
      assert.equal(requests.length, 0, 'Initialising the widget leaves Penny untouched')

      const dialog = page.getByRole('dialog', {name: 'Share feedback'})
      const frame = dialog.frameLocator('iframe')
      const close = dialog.getByRole('button', {name: 'Close feedback'})
      await cancel.click()
      await expect(frame.getByRole('heading', {name: cases[0].question})).toBeVisible()
      assert.equal(requests.length, 1)
      assert.equal((await requests[0].allHeaders()).referer, hostOrigin + '/')
      await close.click()
      await expect(dialog).toHaveCount(0)
      await expect(cancel).toBeFocused()
      assert.deepEqual(requests.map(request => request.method()), ['GET'], 'Dismissing a prompt records no answer')

      for (const item of cases) {
        await page.getByRole('button', {name: item.button}).click()
        await expect(frame.getByRole('heading', {name: item.question})).toBeVisible()
        const prompt = page.frames().find(child => child.url().startsWith(origin + promptPath))
        assert.ok(prompt)
        await page.evaluate(axe)
        assert.deepEqual(await page.evaluate(async () => (await window.axe.run({iframes: false})).violations.map(({id}) => id)), [])
        const bounds = await dialog.boundingBox()
        assert.ok(bounds.x >= 0 && bounds.x + bounds.width <= width)
        assert.ok(await prompt.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
        const answer = `${item.answer} (${width})`
        const textbox = frame.getByRole('textbox', {name: 'Your feedback'})
        const limit = await textbox.evaluate(input => input.maxLength)
        const extra = 'More context. '
        const fullAnswer = width === 1440 && item === cases[1]
          ? `${answer}\n${extra.repeat(Math.ceil(limit / extra.length)).slice(0, limit - answer.length - 2)}.`
          : answer
        await textbox.fill(fullAnswer)
        const submitted = page.waitForResponse(response => response.request().method() === 'POST' && response.url().includes(promptPath))
        await frame.getByRole('button', {name: 'Send feedback'}).click()
        const result = await submitted
        assert.equal(result.status(), 200)
        assert.equal(await runtime.db.prepare(`
          SELECT v.wording FROM evidence_versions v JOIN evidence_items e ON e.id=v.evidence_id
          WHERE e.source_label=? AND substr(v.wording,1,length(?))=?
        `).bind(item.label, answer, answer).first('wording'), fullAnswer)
        assert.equal(result.headers()['cache-control'], 'no-store')
        assert.equal(result.headers()['set-cookie'], undefined)
        await expect(frame.getByRole('heading', {name: 'Thank you for your feedback'})).toBeVisible()

        const replay = (targetOrigin, headers = {}) => fetch(new URL(promptPath + new URL(result.url()).search, targetOrigin), {
          method: 'POST', headers: {Origin: targetOrigin, 'Content-Type': 'application/x-www-form-urlencoded', ...headers},
          body: result.request().postData(),
        })
        if (width === 1440 && item === cases[0]) {
          assert.equal((await replay(origin, {Origin: hostOrigin})).status, 403)
          assert.equal((await replay(origin)).status, 200)
          const other = await startBrowserRuntime({bindings: {SETUP_TOKEN: setupToken}})
          try {
            const {configure: configureOther} = await claimOwner(other.origin, 'Aspen Books')
            assert.equal((await configureOther([hostOrigin])).status, 200)
            assert.equal((await replay(other.origin)).status, 403, 'A prompt belongs to the installation that issued it')
            assert.equal(await other.db.prepare("SELECT count(*) n FROM evidence_items WHERE source_label LIKE 'Widget · %'").first('n'), 0)
          } finally {
            await other.close()
          }
          assert.equal((await configure([])).status, 200)
          assert.equal((await replay(origin)).status, 403)
          assert.equal((await configure([hostOrigin])).status, 200)
        }
        await close.click()
        await expect(dialog).toHaveCount(0)
      }
      assert.deepEqual(requests.map(request => request.method()), ['GET', 'GET', 'POST', 'GET', 'POST'])
      assert.deepEqual(errors, [])

      assert.equal((await fetch(origin + '/api/operator/evidence')).status, 401)
      const visitor = await context.newPage()
      await visitor.goto(origin + '/portal/feedback')
      for (const {answer} of cases) await expect(visitor.getByText(answer, {exact: false})).toHaveCount(0)

      const split = cookie.indexOf('=')
      await context.addCookies([{name: cookie.slice(0, split), value: cookie.slice(split + 1), url: origin}])
      const inbox = await context.newPage()
      await inbox.goto(origin + '/app/feedback')
      for (const {label, answer} of cases) {
        const card = inbox.locator('[id^="evidence-"]').filter({hasText: `${answer} (${width})`})
        await expect(card).toHaveCount(1)
        await expect(card.getByText(label, {exact: true})).toBeVisible()
        await expect(card.getByText('Unreviewed', {exact: true})).toBeVisible()
      }
      await expect(inbox.locator('[id^="evidence-"]').filter({hasText: 'Widget ·'})).toHaveCount(width === 1440 ? 2 : 4)
    } finally {
      await context.close()
    }
  }
  console.log('Widget moments passed at 1440 and 390: explicit prompts, private labeled answers, origin admission and one answer on replay.')
} finally {
  await browser?.close()
  await runtime.close()
  if (host.listening) await new Promise((resolve, reject) => host.close(error => error ? reject(error) : resolve()))
}
