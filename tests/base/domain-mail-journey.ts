import { expect } from 'vitest'
import { createPennyApi } from '@/core/app/api'
import type { AppBindings } from '@/core/shared/bindings'
import type { CloudflareEmailMessage } from '@/base-mail'
import { origin } from './support'

export async function proveDomainMailAccess(bindings: AppBindings, latest: () => CloudflareEmailMessage) {
  const app = createPennyApi()
  const post = (path: string, value: object, headers: Record<string, string> = {}) => app.fetch(new Request(origin + path, {
    method: 'POST', headers: { Origin: origin, 'Content-Type': 'application/json', 'CF-Connecting-IP': '192.0.2.72', ...headers },
    body: JSON.stringify(value),
  }), bindings)
  const receipt = (recipient: string) => {
    const message = latest()
    expect(message.to).toEqual([recipient])
    const sender = typeof message.from === 'string' ? message.from : message.from.email
    expect(sender).toBe(bindings.MAIL_FROM)
    return new URL(message.text!.match(/https:\/\/[^\s]+/)![0])
  }

  const owner = bindings.OPERATOR_EMAIL!
  expect((await post('/api/auth/magic-link', { email: owner, returnTo: '/app' })).status).toBe(202)
  const signIn = receipt(owner)
  const session = await post(signIn.pathname, { token: signIn.searchParams.get('token') })
  expect(session.status).toBe(303)
  const cookie = session.headers.get('Set-Cookie')!.split(';')[0]
  expect((await app.fetch(new Request(origin + '/api/operator/moderation', { headers: { Cookie: cookie } }), bindings)).status).toBe(200)

  const customer = 'customer-recorder@example.test'
  expect(customer).not.toBe(owner)
  expect((await post('/api/public/identity/email', { email: customer, displayName: 'Customer recorder' })).status).toBe(202)
  const verification = receipt(customer)
  const token = new URLSearchParams(verification.hash.slice(1)).get('token')
  const verified = await post('/api/public/identity/email/verify', { token })
  expect(verified.status).toBe(200)
  const identity = await verified.json() as { token: string }
  const submitted = await post('/api/public/requests', {
    title: 'Customer mail proof', description: 'Feedback from the verified requester', boardSlug: 'regression', idempotencyKey: crypto.randomUUID(),
  }, { Authorization: `Bearer ${identity.token}` })
  expect(submitted.status).toBe(201)
}
