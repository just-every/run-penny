import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { readFile, stat } from 'node:fs/promises'
import { join } from 'node:path'
import test from 'node:test'
import { main as owner } from '../../scripts/installer/owner-cli.mjs'
import { ownerFixture } from './owner-fixture.mjs'

test('[BASE-OPS-001] owner deployment keeps the approved mail scope on upload, retry and health readback', async t => {
  const { root, provider, env, options } = await ownerFixture(t)
  const from = 'feedback@harbor.example.test'
  const senders = [from, 'updates@harbor.example.test']
  const destinations = [env.OPERATOR_EMAIL, 'requester@example.test']
  const postal = '21 Wharf Road, Brisbane QLD 4000'
  const credentials = { CLOUDFLARE_ACCOUNT_ID: provider.accountId, CLOUDFLARE_API_TOKEN: provider.token }
  const managed = Object.fromEntries(['AUTH_SECRET', 'INSTALLATION_KEY', 'SETUP_TOKEN'].map(key => [key, randomBytes(32).toString('hex')]))
  for (const [environment, restrictions] of [['production', { allowed_destination_addresses: destinations }], ['customers', {}]]) {
    const binding = { name: 'EMAIL', allowed_sender_addresses: senders, ...restrictions }
    const flags = ['--environment', environment]
    const input = { ...env, ...managed, MAIL_PROVIDER: 'cloudflare', MAIL_FROM: from, MAIL_PHYSICAL_ADDRESS: postal, MAIL_SEND_EMAIL: JSON.stringify([binding]) }
    await owner(['deploy', ...flags], input, options)
    const worker = provider.state.workers.get(`penny-${environment}`)
    const uploaded = () => worker.settings.bindings.filter(row => row.name === 'EMAIL')
    assert.deepEqual(uploaded(), [{ type: 'send_email', ...binding }])
    assert.deepEqual(worker.settings.bindings.find(row => row.name === 'MAIL_FROM'), { type: 'plain_text', name: 'MAIL_FROM', text: from })
    assert.equal(worker.secrets.some(row => row.name === 'MAIL_PHYSICAL_ADDRESS' && row.value === postal), true)
    assert.equal(worker.settings.bindings.some(row => ['MAIL_SEND_EMAIL', 'MAIL_API_KEY'].includes(row.name)), false)
    const path = join(root, '.rer/deploy', environment === 'production' ? 'production-secrets.json' : `environments/${environment}/secrets.json`)
    assert.equal((await stat(path)).mode & 0o777, 0o600)
    const saved = JSON.parse(await readFile(path, 'utf8'))
    assert.deepEqual(JSON.parse(saved.MAIL_SEND_EMAIL), [binding])
    assert.equal(saved.MAIL_PHYSICAL_ADDRESS, postal)
    const retry = await owner(['deploy', ...flags], { ...credentials, ...managed }, options)
    assert.equal(retry.changed, false)
    await owner(['health', ...flags], credentials, options)
    if (environment === 'customers') {
      const settings = uploaded()[0]
      const serving = worker.version.resources.bindings.find(row => row.name === 'EMAIL')
      const ownerOnly = [env.OPERATOR_EMAIL]
      const health = extra => owner(['health', ...flags], { ...credentials, ...extra }, options)

      settings.allowed_destination_addresses = ownerOnly
      await assert.rejects(health(), /domain-mail-scope-mismatch/, 'Only script settings restrict delivery')
      delete settings.allowed_destination_addresses

      serving.allowed_destination_addresses = ownerOnly
      await assert.rejects(health(), /domain-mail-scope-mismatch/, 'Only the serving version restricts delivery')

      settings.allowed_destination_addresses = ownerOnly
      const ambient = JSON.stringify([{ ...binding, allowed_destination_addresses: ownerOnly }])
      await assert.rejects(health({ MAIL_SEND_EMAIL: ambient }), /domain-mail-scope-mismatch/, 'Both readbacks match the shell but disagree with the saved grant')
      assert.deepEqual(JSON.parse(await readFile(path, 'utf8')), saved)
    }
  }
})
