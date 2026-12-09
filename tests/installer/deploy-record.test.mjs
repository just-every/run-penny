import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { mkdir, readFile, rename, rm, stat } from 'node:fs/promises'
import { join } from 'node:path'
import test from 'node:test'
import { main as owner } from '../../scripts/installer/owner-cli.mjs'
import { ownerFixture } from './owner-fixture.mjs'

test('[BASE-OPS-001] a named environment deploys from the deploy record at rer\'s place and refuses a Worker it has no record of', async t => {
  const { root, provider, env, options } = await ownerFixture(t)
  const managed = Object.fromEntries(['AUTH_SECRET', 'INSTALLATION_KEY', 'SETUP_TOKEN'].map(key => [key, randomBytes(32).toString('hex')]))
  const credentials = { CLOUDFLARE_ACCOUNT_ID: provider.accountId, CLOUDFLARE_API_TOKEN: provider.token }
  const environment = 'kettle'
  const flags = ['--environment', environment]
  const standard = join(root, '.rer/deploy', `${environment}.json`)
  const earlier = join(root, '.rer/deploy/environments', environment, 'state.json')
  const exists = path => stat(path).then(() => true, () => false)

  // rer's isolated and hosted routes leave the record here; Penny's own deploy writes and reads the same file.
  await owner(['deploy', ...flags], { ...env, ...managed }, options)
  const record = JSON.parse(await readFile(standard, 'utf8'))
  assert.equal(record.kind, 'rer-deploy-owner-state')
  assert.equal(record.worker, `penny-${environment}`)
  assert.equal(record.owned.worker.status, 'created')
  assert.equal(await exists(earlier), false)
  assert.equal((await owner(['deploy', ...flags], { ...credentials, ...managed }, options)).changed, false, 'Penny\'s own Worker passes the owner check')

  // Penny 0.2.9 and earlier kept a named environment's record in its settings folder; those installs keep deploying.
  await mkdir(join(root, '.rer/deploy/environments', environment), { recursive: true, mode: 0o700 })
  await rename(standard, earlier)
  assert.equal((await owner(['deploy', ...flags], { ...credentials, ...managed }, options)).changed, false, 'An earlier install\'s record still owns its Worker')
  assert.equal(await exists(standard), false)

  // A live Worker with no Penny record is someone else's.
  await rm(earlier)
  await assert.rejects(owner(['deploy', ...flags], { ...credentials, ...managed }, options), /resource-name-collision/)
})
