import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import test from 'node:test'
import { main as owner } from '../../scripts/installer/owner-cli.mjs'
import { ownerFixture } from './owner-fixture.mjs'

test('[BASE-OPS-001] a trusted deploy naming MAIL_PROVIDER=none turns saved relay mail off instead of refusing', async t => {
  const { root, provider, env, options } = await ownerFixture(t)
  const managed = Object.fromEntries(['AUTH_SECRET', 'INSTALLATION_KEY', 'SETUP_TOKEN'].map(key => [key, randomBytes(32).toString('hex')]))
  const credentials = { CLOUDFLARE_ACCOUNT_ID: provider.accountId, CLOUDFLARE_API_TOKEN: provider.token }
  const environment = 'kettle'
  const flags = ['--environment', environment]
  const settings = join(root, '.rer/deploy/environments', environment, 'secrets.json')
  const saved = async () => JSON.parse(await readFile(settings, 'utf8'))
  const relay = { MAIL_PROVIDER: 'rer', MAIL_FROM: 'penny@mail.penny.invalid', MAIL_RELAY_URL: 'https://relay.penny.invalid/send', MAIL_API_KEY: 'test-only-relay-key' }

  // A run with relay mail saves its sender, as Kettle's 09:38Z run did.
  await owner(['deploy', ...flags], { ...env, ...relay, ...managed }, options)
  assert.equal((await saved()).MAIL_FROM, relay.MAIL_FROM)

  // rer owns the Worker's held mail secrets: its secret change took the sender off and set MAIL_PROVIDER=none (Kettle,
  // 09:45-09:47Z). Here the fake account stands in for that change.
  const worker = provider.state.workers.get(`penny-${environment}`)
  const sender = ['MAIL_FROM', 'MAIL_RELAY_URL', 'MAIL_API_KEY']
  worker.secrets = worker.secrets.filter(({ name }) => !sender.includes(name)).map(row => row.name === 'MAIL_PROVIDER' ? { ...row, value: 'none' } : row)
  worker.settings.bindings = worker.settings.bindings.filter(({ name }) => !sender.includes(name))

  // The same trusted command naming none now passes in one run: Penny's saved sender, relay address and key are dropped.
  await owner(['deploy', ...flags], { ...credentials, ...managed, MAIL_PROVIDER: 'none' }, options)
  const off = await saved()
  assert.equal(off.MAIL_PROVIDER, 'none')
  for (const name of sender) assert.equal(off[name], undefined, `${name} is dropped`)
  assert.deepEqual(worker.secrets.filter(({ name }) => /^MAIL_/.test(name)), [{ name: 'MAIL_PROVIDER', value: 'none' }])

  // A later run that names no provider keeps the saved choice; a sender given with mail off is still refused.
  assert.equal((await owner(['deploy', ...flags], { ...credentials, ...managed }, options)).changed, false)
  await assert.rejects(owner(['deploy', ...flags], { ...credentials, ...managed, MAIL_PROVIDER: 'none', MAIL_FROM: relay.MAIL_FROM }, options), /incomplete-mail-provider/)
})
