import assert from 'node:assert/strict'
import { mkdir, readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import test from 'node:test'
import { chromium } from '@playwright/test'
import axe from 'axe-core'
import { fixtureKeys, signSettings, testDocument, testTrust } from '../../base/modules/business-settings/testing/index.mjs'
import { startBrowserRuntime } from './base-runtime.mjs'
import { browserOptions } from './browser-options.mjs'
import { viewports } from './acceptance-audit.mjs'

process.env.PENNY_BROWSER_EXECUTABLE ??= chromium.executablePath()

async function configureBusiness(runtime, email) {
  const trust = testTrust({ audience: runtime.origin, email })
  await runtime.configure({
    RER_OWNER_CLAIM_ISSUER: trust.issuer,
    RER_OWNER_CLAIM_INSTALLATION_ID: trust.subject,
    RER_OWNER_CLAIM_PUBLIC_KEYS: JSON.stringify(fixtureKeys),
  })
  return trust
}

test('the declared owner sign-in opens with an editable email and reaches the workspace', { timeout: 240_000 }, async () => {
  const spec = JSON.parse(await readFile('management/integration/deployment-spec.json', 'utf8'))
  const email = 'aisha@harbourphysio.example'
  const company = 'Harbour & Finch Studio'
  const postalAddress = '14 Example Street, Brisbane QLD 4000, Australia'
  const runtime = await startBrowserRuntime({ bindings: { OPERATOR_EMAIL: email, MAIL_PHYSICAL_ADDRESS: postalAddress } })
  const output = resolve(process.env.PENNY_SIGNIN_SHOTS ?? '../shots')
  await mkdir(output, { recursive: true })
  let browser
  try {
    const claimed = await fetch(runtime.origin + '/auth/bootstrap', {
      method: 'POST', redirect: 'manual',
      headers: { Origin: runtime.origin, 'Content-Type': 'application/json' },
      body: JSON.stringify({ token: 'synthetic-base-browser-setup-token-12345', displayName: 'Aisha Patel', returnTo: '/setup' }),
    })
    assert.equal(claimed.status, 303)
    browser = await chromium.launch(browserOptions())
    for (const viewport of viewports) {
      const context = await browser.newContext({ viewport })
      try {
        const page = await context.newPage(), errors = []
        page.on('pageerror', error => errors.push(error.message))
        const capture = async (name, checkAccessibility = false) => {
          await page.evaluate(() => document.fonts.ready)
          assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false)
          if (checkAccessibility) {
            await page.evaluate(axe.source)
            const violations = await page.evaluate(async () => (await window.axe.run()).violations
              .filter(result => ['serious', 'critical'].includes(result.impact))
              .map(result => result.id))
            assert.deepEqual(violations, [], `${name} at ${viewport.width}px`)
          }
          await page.screenshot({ path: resolve(output, `${name}-${viewport.width}.png`), fullPage: true })
        }
        const assertBrand = async (name = company) => {
          assert.equal(await page.title(), name)
          assert.equal(await page.locator('[data-rer-name]:visible').innerText(), name)
        }
        const target = new URL(spec.surfaces.app.signIn.path, runtime.origin)
        if (spec.surfaces.app.signIn.loginHint) target.searchParams.set('login_hint', email)
        const before = runtime.outbox.length
        await page.goto(target.href, { waitUntil: 'networkidle' })
        const input = page.getByRole('textbox', { name: 'Operator email', exact: true })
        assert.equal(await input.inputValue(), email)
        assert.equal(runtime.outbox.length, before, 'opening sign-in sends no email')
        await input.fill('jules@harbourphysio.example')
        assert.equal(await input.inputValue(), 'jules@harbourphysio.example')
        await input.fill(email)
        await capture('signin-prefilled')
        const message = await runtime.signInMail(email, async () => {
          await page.getByRole('button', { name: 'Send sign-in link', exact: true }).click()
          await page.getByRole('status').filter({ hasText: 'check your email' }).waitFor()
        })
        await capture('signin-requested')
        assert.equal(runtime.outbox.length, before + 1, 'one request sends one email')
        await page.goto(message.url)
        if (viewport === viewports[1]) {
          assert.equal(message.subject, `Your sign-in link for ${company}`)
          assert.equal(await page.locator('[data-rer-name]').innerText(), company)
        }
        await page.getByRole('button', { name: 'Confirm', exact: true }).click()
        await page.waitForURL(url => url.pathname === '/setup' || url.pathname.startsWith('/app'))
        if (new URL(page.url()).pathname === '/setup') {
          await page.getByRole('button', { name: 'Finish setup', exact: true }).click()
          await page.waitForURL(url => url.pathname.startsWith('/app'))
          assert.equal(await runtime.db.prepare('SELECT postal_address FROM penny_mail_identity').first('postal_address'),postalAddress)
          const saved = await context.request.put(runtime.origin+'/api/operator/settings/business',{
            headers:{Origin:runtime.origin},data:{companyName:company,postalAddress},
          })
          assert.equal(saved.status(),200)
          await page.reload({waitUntil:'networkidle'})
        }
        await page.waitForURL(url => url.pathname.startsWith('/app'))
        await page.waitForLoadState('networkidle')
        await capture('owner-workspace', true)
        await assertBrand()
        await page.goto(runtime.origin + '/app/search', { waitUntil: 'networkidle' })
        assert.equal(await page.getByRole('searchbox', { name: `Search ${company}`, exact: true }).count(), 1)
        await page.goto(runtime.origin + '/', { waitUntil: 'networkidle' })
        await capture('board-signed-in', true)
        await assertBrand()
        await context.clearCookies()
        const initial = await context.request.get(runtime.origin + '/')
        assert.equal(initial.status(), 200)
        assert.equal(initial.headers()['set-cookie'], undefined)
        const html = await initial.text()
        assert.ok(!html.includes(email) && !html.includes(postalAddress), 'public markup omits private setup fields')
        assert.ok(html.includes('<title>Harbour &amp; Finch Studio</title>'))
        assert.ok(html.includes('aria-label="Harbour &amp; Finch Studio feedback portal"'))
        await page.goto(runtime.origin + '/', { waitUntil: 'networkidle' })
        await capture('board-signed-out', true)
        await assertBrand()
        await page.getByRole('link', { name: 'Roadmap', exact: true }).click()
        await page.waitForURL('**/portal/roadmap')
        await assertBrand()
        const docs = await page.goto(runtime.origin + '/docs', { waitUntil: 'networkidle' })
        assert.equal(docs.status(), 200)
        assert.equal(await page.title(), 'Penny docs')
        assert.ok(!(await docs.text()).includes(company.replace('&', '&amp;')))
        await page.getByRole('link', { name: 'Penny', exact: true }).first().click()
        await page.waitForURL(runtime.origin + '/')
        await page.getByRole('link', { name: `${company} feedback portal`, exact: true }).waitFor()
        await assertBrand()
        for (const query of ['', '?login_hint=incomplete']) {
          await page.goto(runtime.origin + spec.surfaces.app.signIn.path + query, { waitUntil: 'networkidle' })
          assert.equal(await input.inputValue(), '', 'absent and incomplete hints leave email empty')
          if (!query) {
            await capture('signin-branded')
            assert.equal(await page.title(), company)
            assert.equal(await page.getByRole('heading', { level: 1 }).innerText(), `Sign in to ${company}`)
          }
        }
        assert.deepEqual(errors, [])
      } finally { await context.close() }
    }
    const renamed = 'Harbour & Finch "Research, Design and Conservation Cooperative of the Northern Coast"'
    const invitee = 'staff@harbourfinch.example'
    const trust = await configureBusiness(runtime, email)
    const settings = await signSettings(testDocument({
      iss: trust.issuer, aud: trust.audience, sub: trust.subject, email, values: { display_name: renamed },
      team: [{ email: invitee, name: 'Morgan Finch', role: 'member', invite: 1 }],
    }))
    const paired = await fetch(runtime.origin + '/api/rer/business-settings', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ settings }),
    })
    assert.equal(paired.status, 200)
    const invitation = runtime.outbox.at(-1)
    assert.equal(invitation.email, invitee)
    assert.equal(invitation.subject, `You're invited to ${renamed}`)
    assert.deepEqual(invitation.from, { email: 'penny@example.test' })
    const confirmation = await fetch(invitation.url)
    assert.equal(confirmation.status, 200)
    const escaped = renamed.replace('&', '&amp;').replaceAll('"', '&quot;')
    assert.ok((await confirmation.text()).includes(`Accept your invitation to ${escaped}`))
    const updated = await fetch(runtime.origin + '/portal/updates')
    assert.equal(updated.status, 200)
    const updatedHtml = await updated.text()
    assert.ok(updatedHtml.includes(`<title>${escaped}</title>`))
    assert.ok(updatedHtml.includes(`aria-label="${escaped} feedback portal"`))
    assert.ok(!updatedHtml.includes(invitee) && !updatedHtml.includes(company) && !updatedHtml.includes(email) && !updatedHtml.includes(postalAddress))
    const unknown = await fetch(runtime.origin + '/this-page-does-not-exist')
    assert.equal(unknown.status, 404)
    assert.ok((await unknown.text()).includes(`<title>${escaped}</title>`))
  } finally { await browser?.close(); await runtime.close() }
})

test('a Business invitation uses the linked sender name before local setup', { timeout: 240_000 }, async () => {
  const email = 'owner@cedarworks.example'
  const invitee = 'staff@cedarworks.example'
  const companyName = 'Cedar Works Cooperative'
  const fromAddress = 'feedback@cedarworks.example'
  const setupToken = crypto.randomUUID()
  const runtime = await startBrowserRuntime({ bindings: { OPERATOR_EMAIL: email, MAIL_FROM: fromAddress, SETUP_TOKEN: setupToken } })
  try {
    const bootstrap = await fetch(runtime.origin + '/auth/bootstrap', {
      method: 'POST', redirect: 'manual', headers: { Origin: runtime.origin, 'Content-Type': 'application/json' },
      body: JSON.stringify({ token: setupToken, displayName: 'Cedar owner' }),
    })
    assert.equal(bootstrap.status, 303)
    const trust = await configureBusiness(runtime, email)
    const settings = await signSettings(testDocument({
      iss: trust.issuer, aud: trust.audience, sub: trust.subject, email,
      values: { display_name: companyName },
      team: [{ email: invitee, name: 'Taylor Cedar', role: 'member', invite: 1 }],
    }))
    const response = await fetch(runtime.origin + '/api/rer/business-settings', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ settings }),
    })
    assert.equal(response.status, 200)
    assert.equal(await runtime.db.prepare('SELECT company_name FROM penny_mail_identity').first(), null)
    const invitation = runtime.outbox.at(-1)
    assert.equal(invitation.email, invitee)
    assert.equal(invitation.subject, `You're invited to ${companyName}`)
    assert.deepEqual(invitation.from, { email: fromAddress, name: companyName })
  } finally { await runtime.close() }
})

test('software documentation opens when the installation branding is unavailable', { timeout: 240_000 }, async () => {
  const runtime = await startBrowserRuntime({ bindings: { RER_OWNER_CLAIM_ISSUER: 'https://business.example' } })
  try {
    for (const path of ['/docs', '/docs/install']) {
      const response = await fetch(runtime.origin + path)
      assert.equal(response.status, 200, path)
      assert.match(await response.text(), /<title>[^<]*Penny docs<\/title>/)
    }
  } finally { await runtime.close() }
})
