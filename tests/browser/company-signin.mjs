import assert from 'node:assert/strict'
import { createHash, randomBytes } from 'node:crypto'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { createServer } from 'node:https'
import { resolve } from 'node:path'
import { chromium } from '@playwright/test'
import { signRequester } from '../../examples/host-identity/sign.mjs'
import { browserOptions } from './browser-options.mjs'
import { startBrowserRuntime } from './base-runtime.mjs'
import { explicitConsentBoard } from './explicit-consent-board.mjs'
import { tlsIdentity } from '../data/tls-runtime.mjs'

const settings = '/api/operator/settings/company-signin'
const flow = '/api/public/identity/company'
const title = 'Schedule company reports'
const hostName = 'Company customer'
const company = 'Fixture Company'
const companyAction = 'Sign in with ' + company
const axe = await readFile(new URL('../../node_modules/axe-core/axe.min.js', import.meta.url), 'utf8')
const hash = value => createHash('sha256').update(value).digest('hex')
const absolute = (origin, path) => new URL(path, origin).href

async function prepareOwner(runtime, context, page, setupToken, login) {
  const { origin } = runtime
  const bootstrap = await context.request.post(origin + '/auth/bootstrap', {
    maxRedirects: 0, headers: { Origin: origin },
    data: { token: setupToken, displayName: 'Owner', returnTo: '/app' },
  })
  assert.equal(bootstrap.status(), 303)
  const setup = await context.request.post(origin + '/setup', {
    maxRedirects: 0, headers: { Origin: origin },
    form: { companyName: company, postalAddress: '1 Fixture Street', confirm: 'yes',
      timezone: 'Australia/Brisbane', quietEnabled: 'yes', quietStart: '20', quietEnd: '8' },
  })
  assert.equal(setup.status(), 303)
  const write = (path, data, method = 'POST') => context.request.fetch(origin + path, { method, headers: { Origin: origin }, data })
  assert.equal((await write(settings, { loginUrl: 'http://product.example.test/login' }, 'PUT')).status(), 400)
  assert.equal((await fetch(origin + settings)).status, 401)
  assert.equal((await fetch(origin + settings, {
    method: 'PUT', headers: { Origin: origin, 'Content-Type': 'application/json' }, body: JSON.stringify({ loginUrl: login }),
  })).status, 401)

  assert.equal((await write('/api/operator/boards', { name: 'Feedback', slug: 'feedback', visibility: 'public' })).status(), 201)
  const cookie = (await context.cookies(origin)).map(row => row.name + '=' + row.value).join('; ')
  await explicitConsentBoard(origin, 'feedback', cookie)
  const draft = await write('/api/operator/requests', { title, description: 'Prepare monthly reports', boardSlug: 'feedback', evidenceIds: [] })
  assert.equal(draft.status(), 201)
  const { slug } = await draft.json()
  assert.equal((await write('/api/operator/moderation/' + slug, {
    verdict: 'approved', title, description: 'Prepare monthly reports', boardSlug: 'feedback', displayName: 'Product team',
  })).status(), 200)

  await page.goto(origin + '/app/settings')
  const input = page.getByLabel('HTTPS login URL')
  await input.fill(login)
  await page.getByRole('button', { name: 'Save company sign-in settings' }).click()
  await page.getByText('Company sign-in settings saved.', { exact: true }).waitFor()
  await page.reload()
  await input.waitFor()
  assert.equal(await input.inputValue(), login)
  return { slug, clear: async () => {
    assert.equal((await write(settings, { loginUrl: null }, 'PUT')).status(), 200)
  } }
}

async function startHost(tls) {
  let handle
  const server = createServer(tls, async (request, response) => {
    const target = new URL(request.url, origin)
    if (target.pathname !== '/login') {
      response.writeHead(404).end()
      return
    }
    try {
      const { callback, alreadySignedIn } = await handle(target)
      if (alreadySignedIn) {
        response.writeHead(302, { Location: callback.href, 'Cache-Control': 'no-store' }).end()
        return
      }
      response.writeHead(200, { 'Content-Type': 'text/html', 'Cache-Control': 'no-store' })
      const href = callback.href.replaceAll('&', '&amp;').replaceAll('"', '&quot;')
      response.end(`<!doctype html><html lang="en"><title>Fixture product</title>
        <main><h1>Sign in to your product</h1><a href="${href}">Continue to Penny</a></main></html>`)
    } catch {
      response.writeHead(500)
      response.end('Fixture login failed')
    }
  })
  await new Promise((ready, reject) => server.once('error', reject).listen(0, '127.0.0.1', ready))
  const origin = 'https://127.0.0.1:' + server.address().port
  return {
    origin, login: origin + '/login?source=feedback',
    onLogin: callback => { handle = callback },
    async close() {
      server.closeAllConnections()
      await new Promise(done => server.close(done))
    },
  }
}

async function verifyAxe(page) {
  await page.evaluate(axe)
  assert.deepEqual(await page.evaluate(async () => (await window.axe.run()).violations
    .filter(result => ['serious', 'critical'].includes(result.impact)).map(result => result.id)), [])
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false)
}

async function journey(runtime, host, browser, width, secret, setupToken) {
  const { origin, db } = runtime, viewport = { width, height: width === 390 ? 844 : 900 }
  const owner = await browser.newContext({ viewport })
  try {
    assert.equal((await (await fetch(origin + flow)).json()).enabled, false)
    const { slug, clear } = await prepareOwner(runtime, owner, await owner.newPage(), setupToken, host.login)
    const requestPath = '/portal/feedback/' + slug
    const requestDestination = requestPath + '?source=fixture'
    const user = { email: 'company-customer@example.test', displayName: hostName, accountId: 'fixture-account',
      accountName: 'Private account context', revenueCents: 98211 }
    let accepted
    for (const scenario of ['fresh submission', 'held vote', 'expired state', 'replayed state', 'tampered state', 'expired assertion', 'forged assertion', 'off-origin return']) {
      const context = await browser.newContext({ viewport, ignoreHTTPSErrors: true })
      try {
        if (scenario === 'replayed state') await context.addInitScript(({ origin, verifier, returnTo }) => {
          if (location.origin === origin && location.pathname === '/portal/company-signin/return') {
            sessionStorage.setItem('penny_company_signin_attempt', JSON.stringify({ verifier, returnTo }))
          }
        }, { origin, verifier: accepted.verifier, returnTo: requestDestination })
        const page = await context.newPage()
        let hostVisits = 0, cookiesSet = 0, status
        const external = [], navigationFailures = []
        page.on('requestfailed', request => {
          if (request.isNavigationRequest()) navigationFailures.push(request.failure()?.errorText)
        })
        page.on('request', request => {
          const target = new URL(request.url())
          if (target.origin !== origin && target.origin !== host.origin) external.push(target.origin)
          assert.ok(!target.searchParams.has('claims') && !target.searchParams.has('signature'))
          if (scenario === 'held vote' && target.pathname === flow + '/complete') accepted = request.postDataJSON()
        })
        page.on('response', response => {
          if (response.headers()['set-cookie']) cookiesSet++
          if (response.url() === origin + flow + '/complete') status = response.status()
        })
        if (scenario === 'off-origin return') await context.route(url => url.pathname === flow + '/start', route => {
          const target = new URL(route.request().url())
          target.searchParams.set('returnTo', '//outside.example.test/portal/feedback/' + slug)
          return route.continue({ url: target.href })
        })
        host.onLogin(async target => {
          hostVisits++
          assert.equal(target.pathname, '/login')
          assert.equal(target.searchParams.get('source'), 'feedback')
          const callback = new URL(target.searchParams.get('redirect'))
          assert.equal(callback.origin, origin)
          assert.equal(callback.pathname, '/portal/company-signin/return')
          const state = callback.searchParams.get('companyState')
          assert.ok(state)
          if (scenario === 'expired state') {
            const changed = await db.prepare('UPDATE penny_requester_company_states SET expires_at=? WHERE state_hash=?')
              .bind(new Date(Date.now() - 60_000).toISOString(), hash(state)).run()
            assert.equal(changed.meta.changes, 1)
          }
          const assertion = scenario === 'replayed state' ? { claims: accepted.claims, signature: accepted.signature }
            : signRequester(user, {
              secret: scenario === 'forged assertion' ? randomBytes(32).toString('hex') : secret,
              appOrigin: origin, state,
              ...(scenario === 'expired assertion' ? { now: new Date(Date.now() - 2 * 86400000) } : {}),
            })
          if (scenario === 'replayed state') callback.searchParams.set('companyState', accepted.state)
          if (scenario === 'tampered state') callback.searchParams.set('companyState', (state[0] === 'A' ? 'B' : 'A') + state.slice(1))
          callback.hash = new URLSearchParams(assertion).toString()
          return { callback, alreadySignedIn: scenario === 'fresh submission' }
        })
        await page.goto(absolute(origin, requestDestination))
        await page.getByRole('heading', { name: title }).waitFor()
        if (scenario === 'fresh submission') {
          const otherTab = await context.newPage()
          await otherTab.goto(absolute(origin, requestPath))
          await otherTab.getByRole('button', { name: 'Vote', exact: true }).click()
          await otherTab.getByRole('button', { name: 'Send verification link' }).waitFor()
          await otherTab.close()
          await page.goto(origin + '/portal/feedback/new')
        }
        if (scenario === 'held vote') {
          await page.getByRole('button', { name: 'Vote', exact: true }).click()
          await page.waitForURL(url => url.origin === origin && url.pathname === '/portal/feedback/new' && url.searchParams.get('returnTo') === requestDestination)
          await page.getByRole('button', { name: 'Send verification link' }).waitFor()
        }
        const start = page.waitForResponse(response => new URL(response.url()).pathname === flow + '/start')
        await page.getByRole('button', { name: companyAction }).click()
        const redirect = await start
        assert.equal(redirect.status(), 302, scenario)
        assert.equal(new URL(redirect.headers().location).origin, host.origin, scenario)
        if (scenario !== 'fresh submission') {
          await page.getByRole('link', { name: 'Continue to Penny' }).click({ timeout: 10_000 }).catch(() => {
            const current = new URL(page.url())
            assert.fail(`${scenario}: product login did not render at ${current.origin}${current.pathname}; host visits ${hostVisits}; ${navigationFailures.join(', ')}`)
          })
        }
        if (scenario === 'fresh submission' || scenario === 'held vote' || scenario === 'off-origin return') {
          const expected = scenario === 'fresh submission' ? '/portal/feedback/new' : scenario === 'held vote' ? requestDestination : '/'
          await page.waitForURL(absolute(origin, expected), { timeout: 10_000 })
          await page.getByText('Signed in as ' + hostName).waitFor()
          if (scenario === 'fresh submission') await page.getByRole('button', { name: 'Send for review' }).waitFor()
          if (scenario === 'held vote') await page.getByRole('button', { name: 'Remove vote', exact: true }).waitFor()
          assert.ok(await page.evaluate(() => Boolean(localStorage.getItem('penny_requester_session'))))
          assert.equal(status, 200)
          await verifyAxe(page)
          assert.equal(await page.getByText('Private account context').count(), 0)
        } else {
          const retry = page.getByRole('link', { name: 'Try signing in again' })
          await retry.waitFor()
          assert.equal(new URL(await retry.getAttribute('href'), origin).searchParams.get('returnTo'), requestDestination)
          assert.equal(status, 401)
          assert.ok(await page.evaluate(() => !localStorage.getItem('penny_requester_session')))
        }
        assert.equal(new URL(page.url()).hash, '')
        assert.equal(new URL(page.url()).search, scenario === 'held vote' ? '?source=fixture' : '')
        assert.equal(hostVisits, 1)
        assert.equal(cookiesSet, 0)
        assert.equal((await context.cookies()).length, 0)
        assert.deepEqual(external, [])
      } finally {
        await context.close()
      }
    }
    assert.equal(await db.prepare('SELECT count(*) n FROM native_requester_sessions').first('n'), 3)
    assert.equal(await db.prepare('SELECT count(*) n FROM request_votes').first('n'), 1)
    assert.equal(await db.prepare('SELECT count(*) n FROM requester_update_permissions').first('n'), 0)
    assert.equal(await db.prepare('SELECT revenue_cents FROM accounts').first('revenue_cents'), 98211)
    assert.equal(runtime.outbox.length, 0)
    assert.equal((await fetch(origin + '/portal/feedback/absent-request')).status, 404)
    assert.ok(await db.prepare('SELECT count(*) n FROM penny_requester_company_states').first('n') > 0)
    await clear()
    assert.equal(await db.prepare('SELECT count(*) n FROM penny_requester_company_states').first('n'), 0)
    assert.equal((await (await fetch(origin + flow)).json()).enabled, false)
  } finally {
    await owner.close()
  }
}

const fixtureDirectory = await mkdtemp(resolve('..', '.penny-company-signin-'))
let host, browser
try {
  host = await startHost(await tlsIdentity(fixtureDirectory))
  browser = await chromium.launch(browserOptions())
  for (const width of [1440, 390]) {
    const secret = randomBytes(32).toString('hex'), setupToken = randomBytes(32).toString('hex')
    const runtime = await startBrowserRuntime({ bindings: { PORTAL_IDENTITY_SECRET: secret, SETUP_TOKEN: setupToken } })
    try {
      await journey(runtime, host, browser, width, secret, setupToken)
      console.log(`Company sign-in passed at ${width}px`)
    } finally {
      await runtime.close()
    }
  }
} finally {
  try {
    await browser?.close()
    await host?.close()
  } finally {
    await rm(fixtureDirectory, { recursive: true, force: true })
  }
}
