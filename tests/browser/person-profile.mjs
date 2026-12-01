import assert from 'node:assert/strict'
import { moderationJourney } from './moderation-runtime.mjs'
import { generatedHeaders, generatedOperatorTransport } from './operator-completeness-transport.mjs'

await moderationJourney('person-profile', async ({ runtime, origin, operator, json, send, person, pageFor, capture }) => {
  const displayName = 'Northwind Profile Fixture'
  const email = 'person-profile@example.test'
  const identity = await person(email, displayName)
  const requester = { Authorization: `Bearer ${identity.token}` }
  const other = await person('other-customer@example.test', 'Other Customer')
  const otherRequester = { Authorization: `Bearer ${other.token}` }

  const boardSlug = 'finance'
  const now = new Date().toISOString()
  async function post(title, headers, approved = false) {
    const description = 'Our finance team needs this workflow.'
    const record = await json('/api/public/requests', {
      title, description, boardSlug, idempotencyKey: crypto.randomUUID(),
    }, headers, 'POST', 201)
    if (approved) {
      await json(`/api/operator/moderation/${record.slug}`, {
        verdict: 'approved', title, description, boardSlug, displayName: 'Finance customer',
      }, operator)
    }
    return { ...record, title }
  }

  const published = await post('Schedule monthly finance exports', requester, true)
  const held = await post('Private forecast workflow', requester)
  const proxyTarget = await post('Add columns to export templates', otherRequester, true)
  const commentBody = 'Private comment about a new reporting timezone.'
  const comment = await json(`/api/public/requests/${published.slug}/comments`, { body: commentBody }, requester, 'POST', 201)
  await send(`/api/public/requests/${published.slug}/follow`, {}, requester, 'POST', 204)
  await send(`/api/public/requests/${published.slug}/follow`, { muted: true }, requester, 'PATCH', 204)
  await json('/api/public/updates/subscription', { subscribed: true }, requester, 'PATCH')
  await json('/api/public/updates/subscription', { subscribed: false }, requester, 'PATCH')
  await json('/api/public/requester/notifications', { muted: true }, requester, 'PATCH')

  const db = runtime.db
  const id = await db.prepare('SELECT requester_id FROM requester_addresses WHERE email = ?').bind(email).first('requester_id')
  const otherId = await db.prepare('SELECT requester_id FROM requester_addresses WHERE email = ?').bind('other-customer@example.test').first('requester_id')
  const internalOwnerId = await db.prepare('SELECT id FROM operators WHERE email = ?').bind('owner@penny.invalid').first('id')
  const accountName = 'Northwind Private Account'
  const account = await json('/api/operator/accounts', { name: accountName, internalOwnerId }, operator, 'POST', 201)
  const otherAccountName = 'Other Private Account'
  const otherAccount = await json('/api/operator/accounts', { name: otherAccountName, internalOwnerId }, operator, 'POST', 201)
  const carriedAddress = 'northwind-carried@example.test'
  await db.batch([
    db.prepare('INSERT INTO requester_account_links (requester_id, account_id, created_at) VALUES (?, ?, ?)').bind(id, account.id, now),
    db.prepare('INSERT INTO requester_account_links (requester_id, account_id, created_at) VALUES (?, ?, ?)').bind(otherId, otherAccount.id, now),
    db.prepare('INSERT INTO requester_addresses (id, requester_id, email, suppressed_at, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)')
      .bind(crypto.randomUUID(), id, carriedAddress, now, now, now),
  ])

  const sourceLabel = 'Zendesk ticket 738'
  const evidenceWording = 'Private Zendesk excerpt about export columns.'
  const sourceUrl = 'https://northwind.zendesk.com/agent/tickets/738'
  const evidence = await json('/api/operator/evidence', {
    sourceType: 'free_text', sourceLabel, wording: evidenceWording, observedAt: now, accountId: account.id,
  }, operator, 'POST', 201)
  const importanceLabel = 'Required this quarter'
  await json('/api/operator/boards/finance/vote-importance', {
    enabled: true, labels: ['Nice to have', 'Important', importanceLabel],
  }, operator, 'PUT')
  await json(`/api/operator/requests/${proxyTarget.slug}/proxy-votes`, {
    requesterId: id, evidenceId: evidence.id, source: evidenceWording, sourceUrl, importance: 3,
  }, operator)
  await json(`/api/operator/requests/${published.slug}/proxy-votes`, {
    requesterId: otherId, evidenceId: evidence.id, source: 'The other customer asked for the same workflow.',
  }, operator)

  const page = await pageFor({ cookie: operator.Cookie })
  const profilePath = `/app/requesters/${id}`
  const apiPath = `/api/operator/requesters/${id}`
  const { requestId } = await json(`/api/operator/requests/${published.slug}/context`, undefined, operator)
  const moderationPath = `/app/moderation?item=${requestId}#request-${published.slug}`
  const accountPath = `/app/customers/${account.slug}`
  const profileLink = () => page.getByRole('link', { name: displayName, exact: true })
  const region = name => page.getByRole('region', { name, exact: true })
  async function openProfile(link) {
    assert.equal(await link.getAttribute('href'), profilePath)
    await link.click()
    await page.waitForURL(origin + profilePath)
    await page.getByRole('heading', { name: displayName, exact: true }).waitFor()
  }

  for (const [width, height] of [[1440, 900], [390, 844]]) {
    await page.setViewportSize({ width, height })
    await page.goto(origin + '/app/search')
    await page.getByLabel('Search Penny', { exact: true }).fill(email)
    await page.getByRole('button', { name: 'Search', exact: true }).click()
    await openProfile(profileLink())

    const posts = region('Posts')
    assert.deepEqual((await posts.getByRole('link').allTextContents()).sort(), [published.title, held.title].sort())
    const postLink = posts.getByRole('link', { name: published.title, exact: true })
    assert.equal(await postLink.getAttribute('href'), moderationPath)

    const votes = region('Votes')
    assert.deepEqual((await votes.getByRole('link').allTextContents()).sort(), [published.title, held.title, proxyTarget.title].sort())
    const proxy = votes.getByRole('listitem').filter({ hasText: proxyTarget.title })
    await proxy.getByText(importanceLabel, { exact: true }).waitFor()
    await proxy.getByText('Proxy vote', { exact: true }).waitFor()

    const follows = region('Follows').getByRole('listitem').filter({ hasText: published.title })
    assert.equal(await follows.getByRole('link').getAttribute('href'), moderationPath)
    await follows.getByText('Request email muted', { exact: true }).waitFor()

    const comments = region('Comments')
    await comments.getByText(commentBody, { exact: true }).waitFor()
    const commentLink = comments.getByRole('link', { name: published.title, exact: true })
    const commentPath = `/app/moderation?item=${requestId}#comment-${comment.id}`
    assert.equal(await commentLink.getAttribute('href'), commentPath)

    const captured = region('Captured evidence').getByRole('listitem').filter({ hasText: evidenceWording })
    await captured.getByText(sourceLabel, { exact: false }).waitFor()
    assert.equal(await captured.getByRole('link', { name: 'Open original source' }).getAttribute('href'), sourceUrl)
    const evidenceLink = captured.getByRole('link', { name: 'View evidence', exact: true })
    const evidencePath = `/app/feedback?item=${evidence.id}#evidence-${evidence.id}`
    assert.equal(await evidenceLink.getAttribute('href'), evidencePath)

    const emailRegion = region('Email permissions')
    await emailRegion.getByText('All requester email muted', { exact: true }).waitFor()
    const verified = emailRegion.getByRole('listitem').filter({ hasText: email }).filter({ has: page.getByText('Verified', { exact: true }) })
    await verified.waitFor()
    const carried = emailRegion.getByRole('listitem').filter({ hasText: carriedAddress })
    await carried.getByText('Unverified', { exact: true }).waitFor()
    await carried.getByText('Address suppressed', { exact: true }).waitFor()
    await emailRegion.getByRole('listitem').filter({ hasText: 'Product updates' }).getByText('Revoked', { exact: true }).waitFor()
    await emailRegion.getByRole('listitem').filter({ hasText: published.title }).getByText('Granted', { exact: true }).waitFor()

    await capture(page, 'OPS-007-profile')

    const accountLink = region('Linked accounts').getByRole('link', { name: accountName, exact: true })
    assert.equal(await accountLink.getAttribute('href'), accountPath)
    await accountLink.click()
    await page.waitForURL(origin + accountPath)
    await openProfile(profileLink())

    await commentLink.click()
    await page.waitForURL(origin + commentPath)
    await page.locator(`[id="comment-${comment.id}"]`).getByText(commentBody, { exact: true }).waitFor()
    await page.getByText(/^Supporters \(/).click()
    await openProfile(page.getByRole('list', { name: 'Supporters', exact: true }).getByRole('link', { name: displayName, exact: true }))

    await evidenceLink.click()
    await page.waitForURL(origin + evidencePath)
    await page.locator(`[id="evidence-${evidence.id}"]`).getByText(`“${evidenceWording}”`, { exact: true }).waitFor()
  }

  const privateValues = [profilePath, displayName, email, carriedAddress, accountName, commentBody, evidenceWording, sourceUrl, held.title]
  function assertPrivate(body, path) {
    for (const value of privateValues) assert.ok(!body.includes(value), `Private profile data appeared at ${path}`)
  }
  const profile = await send(apiPath, undefined, operator)
  assert.match(profile.headers.get('cache-control') ?? '', /no-store/)
  assert.equal((await profile.json()).id, id)
  const direct = await page.goto(origin + profilePath)
  assert.equal(direct.status(), 200)
  assert.match(direct.headers()['cache-control'] ?? '', /no-store/)
  const missing = await page.goto(origin + `/app/requesters/${crypto.randomUUID()}`)
  assert.equal(missing.status(), 404)
  const invalidId = 'x'.repeat(161)
  await send(`/api/operator/requesters/${invalidId}`, undefined, operator, 'GET', 400)
  assert.equal((await page.goto(origin + `/app/requesters/${invalidId}`)).status(), 404)
  const otherProfile = await json(`/api/operator/requesters/${otherId}`, undefined, operator)
  assert.deepEqual(otherProfile.accounts, [{ slug: otherAccount.slug, name: otherAccountName }])
  assert.ok(otherProfile.votes.some(vote => vote.slug === published.slug && vote.proxy))
  assert.ok(!otherProfile.evidence.some(item => item.id === evidence.id))
  assertPrivate(JSON.stringify(otherProfile.evidence), 'other account evidence')

  const generatedPath = await generatedOperatorTransport(profilePath)
  const generatedProfile = await send(generatedPath, undefined, { ...generatedHeaders(origin), ...operator })
  assert.match(generatedProfile.headers.get('cache-control') ?? '', /no-store/)
  assert.ok((await generatedProfile.text()).includes(displayName))
  const crossOrigin = await send(generatedPath, undefined, { ...generatedHeaders('https://foreign.example.test'), ...operator }, 'GET', 403)
  assertPrivate(await crossOrigin.text(), 'cross-origin generated workspace loader')
  for (const [portalPage, headers] of [[await pageFor(), {}], [await pageFor({ token: identity.token }), requester]]) {
    const board = await portalPage.goto(origin + '/portal/feedback')
    assert.equal(board.status(), 200)
    const denied = await portalPage.goto(origin + profilePath)
    assert.equal(denied.status(), 404)
    assertPrivate(await denied.text(), profilePath)
    const requesterRead = await send(apiPath, undefined, headers, 'GET', 401)
    assertPrivate(await requesterRead.text(), apiPath)
    const generated = await portalPage.request.get(origin + generatedPath, { headers: { ...generatedHeaders(origin), ...headers } })
    assert.equal(generated.status(), 404)
    assertPrivate(await generated.text(), 'generated workspace loader')
    for (const path of ['/portal/feedback', `/portal/feedback/${published.slug}`, '/api/public/requests', `/api/public/requests/${published.slug}`]) {
      const publicResponse = await send(path, undefined, headers)
      assertPrivate(await publicResponse.text(), path)
    }
  }

  await send('/api/auth/sign-out', {}, operator, 'POST', 204)
  await send(apiPath, undefined, operator, 'GET', 401)
  const revoked = await send(generatedPath, undefined, { ...generatedHeaders(origin), ...operator }, 'GET', 404)
  assertPrivate(await revoked.text(), 'revoked operator loader')
})
