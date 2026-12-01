import assert from 'node:assert/strict'
import { moderationJourney } from './moderation-runtime.mjs'

await moderationJourney('named-roadmaps', async ({ runtime, origin, operator, send, json, person, pageFor, capture }) => {
 const actor = await runtime.db.prepare('SELECT id FROM operators').first('id')
 const { settings } = await json('/api/operator/settings/status-roadmap', undefined, operator)
 await json('/api/operator/settings/status-roadmap', { ...settings, source: 'approved_items' }, operator, 'PUT')
 const account = await json('/api/operator/accounts', { name: 'Private beta account', internalOwnerId: actor }, operator, 'POST', 201)
 const segment = await json('/api/operator/segments', {
  name: 'Private rollout cohort', rule: { attribute: 'internalOwnerId', operator: 'equals', value: actor },
 }, operator, 'POST', 201)
 const evidence = await json('/api/operator/evidence', {
  sourceType: 'interview', wording: 'Customers shared their reporting and workflow needs.', observedAt: new Date().toISOString(),
 }, operator, 'POST', 201)

 async function commit(title) {
  const decision = await json('/api/operator/decisions', { question: `Should we build ${title}?`, ownerOperatorId: actor }, operator, 'POST', 201)
  const bet = await json(`/api/operator/decisions/${decision.id}/bets`, {
   title, summary: title, urgency: 'This quarter', deliveryShape: 'Small release', successMeasure: 'Customers can complete the workflow',
  }, operator, 'POST', 201)
  await json(`/api/operator/evidence/${evidence.id}/links`, { target: 'bet', targetId: bet.id, stance: 'supporting' }, operator, 'PUT')
  const { itemId } = await json(`/api/operator/decisions/${decision.id}/commit`, {
   selectedCandidateBetId: bet.id, rationale: 'This addresses the customer evidence.', ownerOperatorId: actor,
   confidence: 'medium', reviewAt: '2027-04-01', noViableAlternativeReason: 'One feasible approach',
  }, operator)
  return { itemId, title }
 }

 async function approve(item) {
  await json(`/api/operator/roadmap/${item.itemId}/approve`, {
   publicTitle: item.title, publicSummary: `Planned work for ${item.title}.`, boardSlug: 'finance', requestIds: [],
  }, operator)
 }
 const reporting = await commit('Automatic reporting')
 const workflow = await commit('Reusable workflows')
 const beta = await commit('Early access approvals')
 const unapproved = await commit('Unapproved prototype')
 await approve(reporting)
 await approve(workflow)

 const owner = await pageFor({ cookie: operator.Cookie }), visitor = await pageFor()
 await owner.goto(origin + '/app/settings', { waitUntil: 'domcontentloaded' })
 const panel = owner.getByRole('region', { name: 'Named roadmaps', exact: true })
 const form = panel.getByRole('form', { name: 'Named roadmap settings' })
 const editor = panel.getByLabel('Roadmap to edit')
 async function publish(name, address, items, audience) {
  await editor.selectOption('')
  await form.getByLabel('Roadmap name', { exact: true }).fill(name)
  await form.getByLabel('Roadmap address', { exact: true }).fill(address)
  if (audience) await form.locator('select[name=segmentId]').selectOption(audience)
  for (const item of items) await form.locator(`input[name=itemIds][value="${item.itemId}"]`).check()
  await form.getByRole('button', { name: 'Publish roadmap', exact: true }).click()
  await panel.getByText('Roadmap published.', { exact: true }).waitFor()
  await panel.getByRole('link', { name: 'Open roadmap' }).waitFor()
 }
 await publish('Reporting roadmap', 'reporting', [reporting, unapproved])
 await publish('Workflow roadmap', 'workflow', [workflow])
 await publish('Early access roadmap', 'early-access', [beta], segment.id)
 await capture(owner, 'owner-settings', panel)
 await approve(beta)

 const named = slug => `/portal/roadmaps/${slug}`
 const api = slug => `/api/public/roadmaps/${slug}`
 const betaItem = await runtime.db.prepare('SELECT public_slug FROM roadmap_publications WHERE roadmap_item_id=?').bind(beta.itemId).first('public_slug')
 const restricted = [named('early-access'), `${named('early-access')}/items/${betaItem}`]
 const approvalText = [beta.title, 'Early access roadmap', 'Private rollout cohort', segment.id, account.id]
 await visitor.goto(origin + '/portal/roadmap', { waitUntil: 'domcontentloaded' })
 assert.equal(await visitor.getByRole('link', { name: 'Early access roadmap' }).count(), 0)
 assert.deepEqual(await json('/api/public/roadmap'), [])
 await send('/api/public/roadmap/' + betaItem, undefined, {}, 'GET', 404)
 assert.equal((await visitor.request.get(origin + '/portal/roadmap/' + betaItem)).status(), 404)
 await visitor.getByRole('link', { name: 'Reporting roadmap' }).click()
 const reportingLink = visitor.getByRole('link', { name: reporting.title })
 await reportingLink.waitFor()
 assert.equal(await visitor.getByRole('link', { name: workflow.title }).count(), 0)
 assert.equal(await visitor.getByText(unapproved.title, { exact: false }).count(), 0)
 await capture(visitor, 'reporting-roadmap')
 const reportingHref = await reportingLink.getAttribute('href')
 await reportingLink.click()
 await visitor.getByRole('heading', { name: reporting.title }).waitFor()
 await visitor.getByRole('link', { name: 'Back to roadmap' }).click()
 await reportingLink.waitFor()
 await visitor.getByRole('link', { name: 'All roadmaps' }).click()
 await visitor.getByRole('link', { name: 'Workflow roadmap' }).click()
 await visitor.getByRole('link', { name: workflow.title }).waitFor()
 assert.equal(await visitor.getByRole('link', { name: reporting.title }).count(), 0)
 assert.equal((await visitor.request.get(origin + reportingHref.replace('/reporting/', '/workflow/'))).status(), 404)
 await send(reportingHref.replace('/portal/roadmaps/reporting/', '/api/public/roadmaps/workflow/'), undefined, {}, 'GET', 404)

 async function verifyCustomer(email, displayName, existingPage) {
  const page = existingPage ?? await pageFor()
  await send('/api/public/identity/email', { email, displayName }, {}, 'POST', 202)
  const { url } = runtime.outbox.findLast(message => message.email === email)
  await page.goto(url, { waitUntil: 'domcontentloaded' })
  await page.getByRole('button', { name: 'Verify email', exact: true }).click()
  await page.getByText('Email verified.', { exact: true }).waitFor()
  return page
 }

 const outsiderAddress = 'outsider@example.test'
 const outsider = await verifyCustomer(outsiderAddress, 'Verified outsider')
 const peerAddress = 'account-owner@example.test'
 await send('/api/operator/settings/operators', { email: peerAddress }, operator, 'POST', 202)
 const invitation = runtime.outbox.findLast(message => message.email === peerAddress)
 const peer = await send('/auth/confirm', { token: new URL(invitation.url).searchParams.get('token') }, {}, 'POST', 303)
 await send('/api/auth/session', undefined, { Cookie: peer.headers.get('set-cookie').split(';')[0] })
 const peerId = await runtime.db.prepare('SELECT id FROM operators WHERE email=?').bind(peerAddress).first('id')
 const outsiderAccount = await json('/api/operator/accounts', { name: 'Other customer company', internalOwnerId: peerId }, operator, 'POST', 201)
 await runtime.db.prepare('INSERT INTO requester_account_links(requester_id,account_id,created_at) SELECT requester_id,?,? FROM requester_addresses WHERE email=?')
  .bind(outsiderAccount.id, new Date().toISOString(), outsiderAddress).run()
 for (const page of [visitor, outsider]) {
  assert.equal((await page.context().cookies()).some(cookie => cookie.name.endsWith('penny_roadmap_session')), false)
  const directory = await (await page.request.get(origin + '/api/public/roadmaps')).json()
  assert.deepEqual(directory.map(roadmap => roadmap.slug), ['reporting', 'workflow'])
  for (const path of restricted) {
   const document = await page.goto(origin + path, { waitUntil: 'domcontentloaded' })
   assert.equal(document.status(), 404)
   assert.match(document.headers()['cache-control'], /no-store/)
   await page.getByRole('alert').getByText('This public record is not available.').waitFor()
   const data = await page.request.get(origin + path.replace('/portal/roadmaps/', '/api/public/roadmaps/'))
   assert.equal(data.status(), 404)
   const bodies = (await page.content()) + await data.text()
   for (const value of approvalText) assert.ok(!bodies.includes(value), 'Restricted content is absent')
  }
 }

 const memberAddress = 'member@example.test'
 const memberSession = await person(memberAddress, 'Verified member')
 const member = await verifyCustomer(memberAddress, 'Verified member')
 assert.equal((await member.context().cookies()).some(cookie => cookie.name.endsWith('penny_roadmap_session')), false)
 // The account link is the saved business relationship normally supplied by
 // the signed host identity integration.
 const requesterId = await runtime.db.prepare('SELECT requester_id FROM requester_addresses WHERE email=?').bind(memberAddress).first('requester_id')
 await runtime.db.prepare('INSERT INTO requester_account_links(requester_id,account_id,created_at) VALUES(?,?,?)')
  .bind(requesterId, account.id, new Date().toISOString()).run()
 // An already signed-in customer can follow a shared link after qualifying.
 const firstSharedLink = await member.goto(origin + restricted[1], { waitUntil: 'domcontentloaded' })
 assert.equal(firstSharedLink.status(), 404)
 await member.getByRole('heading', { name: beta.title }).waitFor()
 const firstVisit = await member.goto(origin + restricted[0], { waitUntil: 'domcontentloaded' })
 assert.equal(firstVisit.status(), 200)
 await member.getByRole('link', { name: beta.title }).waitFor()
 await member.goto(origin + '/portal/roadmap', { waitUntil: 'domcontentloaded' })
 await member.getByRole('link', { name: 'Early access roadmap' }).click()
 await member.getByRole('link', { name: beta.title }).waitFor()
 await capture(member, 'audience-roadmap')
 const direct = await member.goto(origin + restricted[1], { waitUntil: 'domcontentloaded' })
 assert.equal(direct.status(), 200)
 assert.match(direct.headers()['cache-control'], /no-store/)
 await member.getByRole('heading', { name: beta.title }).waitFor()
 const memberApi = await member.request.get(origin + api('early-access'))
 assert.equal(memberApi.status(), 200)
 assert.deepEqual((await memberApi.json()).items.map(item => item.title), [beta.title])
 assert.equal((await member.request.get(origin + '/api/public/identity/session')).status(), 401)
 for (const privateValue of ['Private rollout cohort', segment.id, account.id]) assert.ok(!(await member.content()).includes(privateValue))
 const customerWithLink = await pageFor()
 assert.equal((await customerWithLink.goto(origin + restricted[0], { waitUntil: 'domcontentloaded' })).status(), 404)
 await customerWithLink.getByText('Verify your email', { exact: true }).click()
 await customerWithLink.getByLabel('Display name').fill('Verified member')
 await customerWithLink.getByLabel('Email', { exact: true }).fill(memberAddress)
 await customerWithLink.getByRole('button', { name: 'Send verification link' }).click()
 await customerWithLink.getByText('Check your email for a verification link.').waitFor()
 await customerWithLink.goto(runtime.outbox.findLast(message => message.email === memberAddress).url, { waitUntil: 'domcontentloaded' })
 await customerWithLink.getByRole('button', { name: 'Verify email', exact: true }).click()
 await customerWithLink.getByRole('link', { name: 'Back to the roadmap' }).click()
 await customerWithLink.getByRole('link', { name: beta.title }).waitFor()
 await json(`/api/operator/accounts/${account.id}`, { name: 'Private beta account', internalOwnerId: peerId }, operator, 'PATCH')
 assert.equal((await member.request.get(origin + restricted[0])).status(), 404)
 assert.equal((await member.request.get(origin + restricted[1].replace('/portal/', '/api/public/'))).status(), 404)
 await json(`/api/operator/accounts/${account.id}`, { name: 'Private beta account', internalOwnerId: actor }, operator, 'PATCH')
 await verifyCustomer(outsiderAddress, 'Verified outsider', member)
 assert.equal((await member.context().cookies()).some(cookie => cookie.name.endsWith('penny_roadmap_session')), false)
 assert.equal((await member.request.get(origin + restricted[0])).status(), 404)
 const memberHeaders = { Authorization: `Bearer ${memberSession.token}` }
 await json(`/api/operator/roadmap/${beta.itemId}/withdraw`, {}, operator)
 await send(api('early-access') + '/items/' + betaItem, undefined, memberHeaders, 'GET', 404)
 assert.deepEqual((await json(api('early-access'), undefined, memberHeaders)).items, [])
 await json(`/api/operator/requesters/${requesterId}/block`, {}, operator)
 await send(api('early-access'), undefined, memberHeaders, 'GET', 404)
}, [1440, 390])
