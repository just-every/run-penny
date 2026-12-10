import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { readFile, stat, writeFile } from 'node:fs/promises'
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
    if (environment === 'production') {
      await t.test('the same answer can be resupplied without rewriting approval', async () => {
        const equivalent = JSON.stringify([binding], null, 2)
        const result = await owner(['deploy', ...flags], { ...credentials, ...managed, MAIL_SEND_EMAIL: equivalent }, options)
        assert.equal(result.changed, false)
        assert.deepEqual(JSON.parse(await readFile(path, 'utf8')), saved)
      })
      await t.test('a conflicting retry preserves the restricted grant', async () => {
        const before = provider.state.calls.length
        const widened = JSON.stringify([{ name: 'EMAIL', allowed_sender_addresses: senders }])
        await assert.rejects(owner(['deploy', ...flags], { ...credentials, ...managed, MAIL_SEND_EMAIL: widened }, options), /conflicts with the saved/i)
        assert.equal(provider.state.calls.length, before)
        assert.deepEqual(JSON.parse(await readFile(path, 'utf8')), saved)
        assert.deepEqual(worker.version.resources.bindings.filter(row => row.type === 'send_email'), [{ type: 'send_email', ...binding }])
      })
      await t.test('an older install can recover its grant from the private declaration', async () => {
        const legacy = { ...saved }
        delete legacy.MAIL_SEND_EMAIL
        await writeFile(path, JSON.stringify(legacy))
        const result = await owner(['deploy', ...flags], { ...credentials, ...managed }, options)
        assert.equal(result.changed, false)
        assert.deepEqual(JSON.parse(await readFile(path, 'utf8')), saved)
      })
    }
    if (environment === 'customers') {
      const settings = uploaded()[0]
      const serving = worker.version.resources.bindings.find(row => row.name === 'EMAIL')
      const ownerOnly = [env.OPERATOR_EMAIL]
      const health = extra => owner(['health', ...flags], { ...credentials, ...extra }, options)

      // rer's own health readback (0.2.222+) may refuse a changed or disagreeing mail
      // binding before Penny's scope check does; either refusal stops health.
      for (const [label, bindings] of [['script settings', worker.settings.bindings], ['serving version', worker.version.resources.bindings]]) {
        await t.test(`health refuses an additional mail binding in ${label}`, async () => {
          bindings.push({ type: 'send_email', name: 'OTHER_MAIL' })
          try { await assert.rejects(health(), /domain-mail-scope-mismatch|binding-readback-mismatch/) }
          finally { bindings.pop() }
        })
      }
      await t.test('health refuses a serving version with a different MAIL_FROM', async () => {
        const sender = worker.version.resources.bindings.find(row => row.name === 'MAIL_FROM')
        sender.text = 'outside@example.test'
        try { await assert.rejects(health(), /domain-mail-scope-mismatch|binding-readback-mismatch/) }
        finally { sender.text = from }
      })

      settings.allowed_destination_addresses = ownerOnly
      await assert.rejects(health(), /domain-mail-scope-mismatch|binding-readback-mismatch/, 'Only script settings restrict delivery')
      delete settings.allowed_destination_addresses

      serving.allowed_destination_addresses = ownerOnly
      await assert.rejects(health(), /domain-mail-scope-mismatch|binding-readback-mismatch/, 'Only the serving version restricts delivery')

      settings.allowed_destination_addresses = ownerOnly
      const ambient = JSON.stringify([{ ...binding, allowed_destination_addresses: ownerOnly }])
      await assert.rejects(health({ MAIL_SEND_EMAIL: ambient }), /domain-mail-scope-mismatch|binding-readback-mismatch/, 'Both readbacks match the shell but disagree with the saved grant')
      assert.deepEqual(JSON.parse(await readFile(path, 'utf8')), saved)
    }
  }
  await t.test('health checks mail authority even when delivery is off', async () => {
    const flags = ['--environment', 'mail-off']
    await owner(['deploy', ...flags], { ...env, ...managed, MAIL_PROVIDER: 'none' }, options)
    await owner(['health', ...flags], credentials, options)
    const worker = provider.state.workers.get('penny-mail-off')
    worker.version.resources.bindings.push({ type: 'send_email', name: 'OTHER_MAIL' })
    await assert.rejects(owner(['health', ...flags], credentials, options), /domain-mail-scope-mismatch|binding-readback-mismatch/)
  })
})
