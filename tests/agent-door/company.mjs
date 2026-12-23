import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { autonomousPolicy, seconds, signJws } from '../../base/modules/agent-door/conformance/crypto.mjs'
import { createProtocol } from '../../base/modules/agent-door/conformance/protocol.mjs'
import owner from './owner.mjs'

export const surface = JSON.parse(await readFile('agent-surface.json', 'utf8'))
export async function ownerCookie(origin, setup) {
  const boot = await owner({ request: fetch, origin, claim: { path: '/auth/bootstrap', token: setup }, displayName: 'Synthetic owner', returnTo: '/app' })
  return boot.headers.getSetCookie().map(value => value.split(';', 1)[0]).join('; ')
}

export async function authorize(runtime, cookie) {
  const { origin } = runtime
  const pair = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify'])
  const signer = { issuer: 'https://synthetic.invalid', installationId: randomUUID(), kid: randomUUID(), privateKey: pair.privateKey }
  await runtime.configure({
    RER_OWNER_CLAIM_ISSUER: signer.issuer, RER_OWNER_CLAIM_INSTALLATION_ID: signer.installationId,
    RER_OWNER_CLAIM_PUBLIC_KEYS: JSON.stringify({ [signer.kid]: await crypto.subtle.exportKey('jwk', pair.publicKey) }),
  })
  const person = { sub: randomUUID(), email: 'owner@penny.invalid', cookie }
  const c = createProtocol({ origin, fetch, signer, surface, person, business: randomUUID(), agentId: randomUUID(), consent: randomUUID(), revision: 0, seq: 0, points: [] })
  const settings = await signJws(pair.privateKey, signer.kid, 'rer-business-settings+jwt', {
    v: 1, iss: signer.issuer, aud: origin, sub: signer.installationId, business: c.business,
    email: person.email, owner_id: person.sub, jti: randomUUID(), iat: seconds(), exp: seconds() + 300,
    rev: 1, values: {}, logo: null, team: null,
  })
  const paired = await c.request('/api/rer/business-settings', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ settings }) })
  assert.equal(paired.status, 200)
  await paired.body.cancel()
  await c.adopt(autonomousPolicy())
  // The setup link shows only that somebody holds the installation. Such a session reads, but gives no yes.
  const refused = await c.personRequest('/agents/api/pause', { method: 'POST', body: JSON.stringify({ paused: false }) })
  assert.deepEqual([refused.status, (await refused.json()).code], [403, 'person_proof_required'])
  person.cookie = await runtime.signInByLink(person.email)
  // An answer that can hold outside words says so. Check the notice here, so each journey compares only the record.
  const tool = c.tool
  c.tool = async (...args) => {
    const answer = await tool(...args), content = answer.result?.structuredContent
    if (content && '_notice' in content) {
      assert.match(content._notice, /^This answer can hold words from people outside the company\./)
      delete content._notice
    }
    return answer
  }
  return c
}
