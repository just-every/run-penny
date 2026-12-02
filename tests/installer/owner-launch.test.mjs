import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import { chromium } from '@playwright/test'
import { browserOptions } from '../browser/browser-options.mjs'
import { commandEnvironment } from '../../scripts/installer/settings.mjs'
import { freshLocalPort } from '../browser/fresh-local-port.mjs'

const execute = promisify(execFile)
const source = fileURLToPath(new URL('../../', import.meta.url))
const launcher = fileURLToPath(import.meta.resolve('@runeditrun/rer/internal/global/rer.mjs'))

test('[OPS-005] the first detached dev --as owner link opens the configured company workspace', { timeout: 900000 }, async () => {
  const area = await mkdtemp(join(tmpdir(), 'penny-owner-launch-'))
  const root = join(area, 'checkout')
  const env = { ...commandEnvironment(), RER_JOBS_DIR: join(area, 'jobs'), RER_SERVERS_DIR: join(area, 'servers'), RER_SERVER_JOURNEY: '1' }
  delete env.RER_LOCAL_OPERATION
  const run = async (...args) => {
    try {
      return (await execute(process.execPath, [launcher, ...args], { cwd: root, env })).stdout
    } catch (error) {
      // The command can include private entry links in its output.
      const detail = error.stderr?.includes('.rer/local/open-url') ? ' (missing owner link receipt)' : ''
      throw new Error(`rer ${args.join(' ')} exited ${error.code}${detail}`)
    }
  }

  try {
    await execute('git', ['clone', '--quiet', '--', source, root])
    const email = 'owner@penny.invalid'
    const company = { name: 'Orchard Signal', address: '37 Juniper Lane', offers: [{ name: 'Field Reports' }] }
    await writeFile(join(root, 'company.json'), JSON.stringify({ OPERATOR_EMAIL: email, company }), { mode: 0o600 })
    const port = await freshLocalPort()
    await run('setup', '--answers', 'company.json', '--port', String(port))
    try {
      const output = await run('dev', '--as', 'owner')
      const link = output.match(/^RER_OPEN (\S+)$/m)?.[1]
      assert.ok(link, 'detached launch announced an entry link')
      const { origin } = new URL(link)
      assert.equal(origin, `http://127.0.0.1:${port}`)
      const browser = await chromium.launch(browserOptions())
      try {
        for (const width of [1440, 390]) {
          const page = await browser.newPage({ viewport: { width, height: 900 } })
          await page.goto(link).catch(() => { throw new Error('Could not open the announced owner link') })
          await page.waitForURL(url => url.pathname === '/app' || url.pathname.startsWith('/app/'))
          const session = await page.request.get(origin + '/auth/session')
          assert.equal(session.status(), 200)
          const { operator } = await session.json()
          assert.equal(operator.role, 'owner')
          assert.equal(operator.email, email)
          const hierarchy = await page.request.get(origin + '/api/operator/hierarchy')
          assert.equal(hierarchy.status(), 200)
          assert.deepEqual((await hierarchy.json()).products.map(product => product.name), ['Field Reports'])
          assert.equal((await page.request.get(origin + '/__dev/personas')).status(), 404, 'owner entry does not unlock persona switching')
          await page.close()
        }
      } finally { await browser.close() }
    } finally { await run('dev', '--stop') }
  } finally { await rm(area, { recursive: true, force: true }) }
})
