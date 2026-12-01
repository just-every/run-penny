import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { chromium, expect } from '@playwright/test'
import { browserOptions } from './browser-options.mjs'
import { startBrowserRuntime } from './base-runtime.mjs'
import { finishFirstRun } from './local-signin.mjs'
import { pacePublicContext } from './public-entry-pacing.mjs'

const axe = await readFile(new URL('../../node_modules/axe-core/axe.min.js', import.meta.url), 'utf8')
const { limits } = JSON.parse(await readFile(new URL('../../seed.json', import.meta.url), 'utf8'))
const png = await readFile(new URL('../../public/brand/portal-icon.png', import.meta.url))
const icoHeader = Buffer.from([0, 0, 1, 0, 1, 0, 32, 32, 0, 0, 1, 0, 32, 0, 0, 0, 0, 0, 22, 0, 0, 0])
icoHeader.writeUInt32LE(png.length, 14)
const ico = Buffer.concat([icoHeader, png])
const brandPath = '/api/operator/settings/branding'
const name = 'Acme'
const website = 'https://acme.example.test/'
const description = 'Help shape Acme products.'
const accent = '#173c2b'

async function save(page, form, status) {
  const [response] = await Promise.all([
    page.waitForResponse(response => new URL(response.url()).pathname === brandPath && response.request().method() === 'PUT'),
    form.getByRole('button', { name: 'Save portal branding', exact: true }).click(),
  ])
  assert.equal(response.status(), status, await response.text())
}

async function checkAsset(origin, url, mimeType, bytes) {
  assert.equal(new URL(url, origin).origin, origin)
  assert.match(url, /^\/api\/public\/branding\/(?:logo|favicon)\/[a-f0-9-]+$/)
  const response = await fetch(new URL(url, origin))
  assert.equal(response.status, 200)
  assert.equal(response.headers.get('content-type'), mimeType)
  assert.equal(response.headers.get('x-content-type-options'), 'nosniff')
  assert.deepEqual(Buffer.from(await response.arrayBuffer()), bytes)
}

async function readBrand(page) {
  const link = page.getByRole('link', { name: `${name} feedback portal` })
  await expect(link).toHaveText(name)
  await expect(link).toHaveAttribute('href', website)
  await expect(page.getByText(description, { exact: true })).toBeVisible()
  await expect(page).toHaveTitle(name)
  const portal = page.locator('.public-portal')
  await expect(portal).toHaveCSS('color-scheme', 'dark')
  await expect.poll(() => portal.evaluate(node => getComputedStyle(node).getPropertyValue('--penny-brand-accent'))).toBe(accent)
  const image = link.locator('img')
  await expect.poll(() => image.evaluate(node => node.complete && node.naturalWidth > 0)).toBe(true)
  const icon = page.locator('head link[rel="icon"]')
  await expect(icon).toHaveCount(1)
  return { logo: await image.getAttribute('src'), favicon: await icon.getAttribute('href') }
}

async function checkLayout(page) {
  assert.equal(await page.evaluate(() => Math.max(document.documentElement.scrollWidth, document.body.scrollWidth) > innerWidth), false)
  await page.evaluate(axe)
  assert.deepEqual(await page.evaluate(async () => (await window.axe.run(document)).violations.filter(row => ['serious', 'critical'].includes(row.impact))), [])
}

const browser = await chromium.launch(browserOptions())
try {
  for (const width of [1440, 390]) {
    const runtime = await startBrowserRuntime()
    let operator, visitor
    try {
      const viewport = { width, height: width === 390 ? 844 : 900 }
      const clientIp = '192.0.2.41', publicIp = '192.0.2.42'
      operator = await browser.newContext({ viewport, extraHTTPHeaders: { 'CF-Connecting-IP': clientIp } })
      visitor = await browser.newContext({ viewport, colorScheme: 'light', extraHTTPHeaders: { 'CF-Connecting-IP': publicIp } })
      await pacePublicContext(operator, runtime, clientIp)
      await pacePublicContext(visitor, runtime, publicIp)
      const bootstrap = await operator.request.post(runtime.origin + '/auth/bootstrap', {
        maxRedirects: 0,
        headers: { Origin: runtime.origin },
        data: { token: 'synthetic-base-browser-setup-token-12345', displayName: 'Owner', returnTo: '/app' },
      })
      assert.equal(bootstrap.status(), 303)
      const settings = await operator.newPage()
      await settings.goto(runtime.origin + '/app/settings')
      await finishFirstRun(settings, async () => {})
      await settings.goto(runtime.origin + '/app/settings')
      const form = settings.getByRole('form', { name: 'Portal branding', exact: true })
      await expect(form.getByLabel('Company name', { exact: true })).toHaveValue('Example Company')
      const publicPage = await visitor.newPage()
      assert.deepEqual(await visitor.cookies(), [])
      assert.equal((await publicPage.goto(runtime.origin + '/')).status(), 200)
      await expect(publicPage).toHaveTitle('Example Company')
      const defaultBrand = publicPage.getByRole('link', { name: 'Example Company feedback portal' })
      await expect(defaultBrand).toHaveAttribute('href', '/')
      await expect(defaultBrand.locator('img, svg')).toHaveCount(0)
      await expect(publicPage.locator('footer .pl-mark')).toBeVisible()
      const defaultIcon = await publicPage.locator('head link[rel="icon"]').getAttribute('href')
      const neutral = await fetch(new URL(defaultIcon, runtime.origin))
      assert.equal(neutral.status, 200)
      assert.match(neutral.headers.get('content-type'), /^image\//)
      await form.getByLabel('Company name', { exact: true }).fill(name)
      await form.getByLabel('Company website').fill(website)
      await form.getByLabel('Portal description').fill(description)
      await form.getByLabel('Portal accent').fill(accent)
      await form.getByLabel('Portal theme').selectOption('dark')
      await form.getByLabel('Show Penny logo').uncheck()
      const logoInput = form.getByLabel('Company logo', { exact: true })
      await logoInput.setInputFiles({ name: 'acme.png', mimeType: 'image/png', buffer: png })
      await form.getByLabel('Favicon', { exact: true }).setInputFiles({ name: 'acme.ico', mimeType: 'image/x-icon', buffer: ico })
      await save(settings, form, 200)
      await expect(settings.getByText('Portal branding saved.', { exact: true })).toBeVisible()
      await expect(form.getByAltText('Saved company logo')).toBeVisible()
      await checkLayout(settings)

      const external = [], pageErrors = []
      publicPage.on('request', request => {
        if (new URL(request.url()).origin !== runtime.origin) external.push(request.url())
      })
      publicPage.on('pageerror', error => pageErrors.push(error.message))
      const home = await publicPage.goto(runtime.origin + '/')
      assert.equal(home.status(), 200)
      const html = await home.text()
      assert.match(html, /<title>Acme<\/title>/)
      assert.match(html, /<img[^>]+src="\/api\/public\/branding\/logo\//)
      assert.match(html, /<link[^>]+rel="icon"[^>]+href="\/api\/public\/branding\/favicon\//)
      const saved = await readBrand(publicPage)
      assert.notEqual(saved.favicon, defaultIcon)
      assert.equal(await publicPage.locator('footer .pl-mark').count(), 0)
      await checkAsset(runtime.origin, saved.logo, 'image/png', png)
      await checkAsset(runtime.origin, saved.favicon, 'image/x-icon', ico)
      await checkLayout(publicPage)
      await publicPage.getByRole('link', { name: 'Updates', exact: true }).click()
      await publicPage.waitForURL('**/portal/updates')
      assert.deepEqual(await readBrand(publicPage), saved)

      for (const [file, status] of [
        [{ name: 'wrong.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.7') }, 400],
        [{ name: 'incomplete.png', mimeType: 'image/png', buffer: png.subarray(0, 33) }, 400],
        [{ name: 'large.png', mimeType: 'image/png', buffer: Buffer.concat([png, Buffer.alloc(limits.uploadBytesPerFile)]) }, 413],
        [{ name: 'active.svg', mimeType: 'image/svg+xml', buffer: Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32"><script>console.log(1)</script></svg>') }, 400],
      ]) {
        await logoInput.setInputFiles(file)
        await save(settings, form, status)
        await expect(settings.getByRole('alert').filter({ hasText: /choose a square|exceeds the upload limit/i })).toBeVisible()
      }
      await publicPage.reload()
      assert.deepEqual(await readBrand(publicPage), saved)
      await checkAsset(runtime.origin, saved.logo, 'image/png', png)
      assert.equal(await runtime.db.prepare('SELECT count(*) n FROM penny_portal_brand_assets').first('n'), 2)

      const stopped = crypto.randomUUID()
      await runtime.db.prepare("INSERT INTO penny_portal_brand_assets VALUES(?,'logo',?,'image/png',?,?,'writing')")
        .bind(stopped, `portal-brand/${stopped}`, png.length, createHash('sha256').update(png).digest('hex')).run()
      await settings.reload()
      const cleanup = settings.getByRole('form', { name: 'Unfinished branding uploads' })
      await cleanup.getByRole('checkbox', { name: 'I confirm these uploads have stopped.' }).check()
      await cleanup.getByRole('button', { name: 'Discard unfinished uploads' }).click()
      await expect(settings.getByText('Unfinished uploads cleared.')).toBeVisible()
      await expect(cleanup).toHaveCount(0)
      assert.equal(await runtime.db.prepare('SELECT count(*) n FROM penny_portal_brand_assets').first('n'), 2)

      await logoInput.setInputFiles([])
      await form.getByLabel('Company website').fill('')
      await form.getByLabel('Portal theme').selectOption('system')
      await form.getByLabel('Show Penny logo').check()
      await save(settings, form, 200)
      await publicPage.reload()
      await expect(publicPage.getByRole('link', { name: `${name} feedback portal` })).toHaveAttribute('href', '/')
      await expect(publicPage.locator('footer .pl-mark')).toBeVisible()
      const background = () => publicPage.locator('.public-portal').evaluate(node => getComputedStyle(node).backgroundColor)
      const light = await background()
      await publicPage.emulateMedia({ colorScheme: 'dark' })
      await expect.poll(background).not.toBe(light)
      assert.deepEqual(external, [])
      assert.deepEqual(pageErrors, [])
      console.log(`portal-branding: signed-out portal at ${width}px and rejected uploads passed`)
    } finally {
      await Promise.allSettled([operator?.close(), visitor?.close()])
      await runtime.close()
    }
  }
} finally {
  await browser.close()
}
