import assert from 'node:assert/strict'
import { moderationJourney } from './moderation-runtime.mjs'

const path = '/api/operator/prioritisation/scorecards'
const scorecardName = 'Finance impact scorecard'
const titles = ['Scheduled reporting', 'Department exports']
const headings = page => page.getByRole('list', { name: 'Ranked ideas' }).getByRole('heading', { level: 3 })
const idea = (page, index) => page.getByRole('article', { name: titles[index], exact: true })

async function rate(page, index, ratings) {
 const card = idea(page, index)
 await card.getByText('Add your ratings', { exact: true }).click()
 const form = card.getByRole('form', { name: `Rate ${titles[index]}` })
 for (const [i, rating] of ratings.entries()) await form.getByRole('spinbutton').nth(i).fill(String(rating))
 await form.getByRole('button', { name: 'Save ratings', exact: true }).click()
 await form.getByRole('status').waitFor()
 await card.getByText('Edit your ratings', { exact: true }).waitFor()
}

await moderationJourney('prioritisation-scorecards', async ({ runtime, origin, operator, json, send, person, pageFor, capture }) => {
 const peerEmail = 'scorecard-peer@example.test'
 await send('/api/operator/settings/operators', { email: peerEmail }, operator, 'POST', 202)
 const invite = runtime.outbox.findLast(message => message.email === peerEmail)
 const token = new URL(invite.url).searchParams.get('token')
 const confirmed = await send('/auth/confirm', { token }, {}, 'POST', 303)
 const peerCookie = confirmed.headers.get('set-cookie').split(';')[0]
 const { operators } = await json('/api/operator/loop/options', undefined, { Cookie: peerCookie })
 const ownerName = 'Maya Patel'
 const ownerActor = operators.find(item => item.label === ownerName)
 const peerActor = operators.find(item => item.id !== ownerActor.id)

 const customer = await person('eli@example.test', 'Eli Wong')
 const requester = { Authorization: `Bearer ${customer.token}` }
 const product = await json('/api/operator/hierarchy/product', { name: 'Harbor platform' }, operator, 'POST', 201)
 const component = await json('/api/operator/hierarchy/component', { name: 'Finance workflows', parentId: product.id }, operator, 'POST', 201)
 const ideas = []
 for (const [index, title] of titles.entries()) {
  const account = await json('/api/operator/accounts', { name: `Reporting account ${index + 1}`, internalOwnerId: [ownerActor.id, peerActor.id][index] }, operator, 'POST', 201)
  const request = await json('/api/public/requests', {
   title: `Request ${title}`, description: 'Finance needs reliable reports for its monthly reviews.', boardSlug: 'finance', idempotencyKey: crypto.randomUUID(),
  }, requester, 'POST', 201)
  await json(`/api/operator/moderation/${request.slug}`, { verdict: 'approved', title: `Request ${title}`, description: 'Reliable monthly reports for finance.', boardSlug: 'finance', displayName: 'Eli Wong' }, operator)
  const options = await json('/api/operator/loop/options', undefined, operator)
  const requestId = options.requests.find(item => item.slug === request.slug).id
  const feature = await json('/api/operator/hierarchy/feature', { name: title, parentId: component.id }, operator, 'POST', 201)
  await json(`/api/operator/hierarchy/feature/${feature.id}/link`, { kind: 'request', targetId: requestId, linked: true }, operator, 'PUT')
  await json('/api/operator/evidence', {
   sourceType: 'sales_call', wording: 'The account asked for reliable month-end reporting.', observedAt: new Date().toISOString(),
   accountId: account.id, requestLinks: [{ id: requestId, stance: 'supporting' }],
  }, operator, 'POST', 201)
  ideas.push({ accountId: account.id })
 }

 const owner = await pageFor({ cookie: operator.Cookie })
 await owner.goto(origin + '/app/prioritisation', { waitUntil: 'networkidle' })
 await owner.getByText('Create scorecard', { exact: true }).click()
 const create = owner.getByRole('form', { name: 'Create scorecard' })
 await create.getByLabel('Scorecard name', { exact: true }).fill(scorecardName)
 await create.getByLabel('Ideas to score', { exact: true }).selectOption('features')
 const first = create.getByRole('group', { name: 'Criterion 1', exact: true })
 await first.getByLabel('Criterion name', { exact: true }).fill('Customer impact')
 await first.getByLabel('Weight', { exact: true }).fill('3')
 await create.getByRole('button', { name: 'Add criterion' }).click()
 const second = create.getByRole('group', { name: 'Criterion 2', exact: true })
 await second.getByLabel('Criterion name', { exact: true }).fill('Confidence')
 await second.getByLabel('Scale', { exact: true }).selectOption('10')
 await create.getByRole('button', { name: 'Save scorecard' }).click()
 await owner.getByRole('link', { name: scorecardName, exact: true }).click()
 await rate(owner, 0, [5, 2])
 await rate(owner, 1, [2, 10])
 assert.deepEqual(await headings(owner).allTextContents(), ['1. Scheduled reporting', '2. Department exports'])

 const peer = await pageFor({ cookie: peerCookie })
 await peer.setViewportSize({ width: 390, height: 844 })
 await peer.goto(owner.url(), { waitUntil: 'networkidle' })
 await rate(peer, 0, [3, 6])
 await rate(peer, 1, [5, 8])
 await idea(peer, 1).getByText('Weighted result 75%', { exact: true }).waitFor()
 assert.deepEqual(await headings(peer).allTextContents(), ['1. Department exports', '2. Scheduled reporting'])
 await idea(peer, 0).getByText('Weighted result 70%', { exact: true }).waitFor()
 await idea(peer, 0).getByText('Maya Patel · 80%', { exact: true }).waitFor()
 await idea(peer, 0).getByText(`${peerActor.label} (you) · 60%`, { exact: true }).waitFor()
 for (const input of ['5 / 5 · weight 3', '2 / 10 · weight 1', '3 / 5 · weight 3', '6 / 10 · weight 1']) {
  await idea(peer, 0).getByText(input, { exact: true }).waitFor()
 }
 await capture(peer, 'two-operator-ranking')

 await owner.reload({ waitUntil: 'networkidle' })
 await owner.getByText('Create account-owner segment', { exact: true }).click()
 const segmentForm = owner.getByRole('form', { name: 'Create account-owner segment' })
 const segmentName = 'Maya’s finance accounts'
 await segmentForm.getByLabel('Segment name').fill(segmentName)
 await segmentForm.getByLabel('Account owner').selectOption(ownerActor.id)
 await segmentForm.getByRole('button', { name: 'Save segment' }).click()
 const segment = owner.getByLabel('Segment', { exact: true })
 await segment.selectOption({ label: segmentName })
 await idea(owner, 0).getByRole('heading', { name: '1. Scheduled reporting' }).waitFor()
 assert.deepEqual(await headings(owner).allTextContents(), ['1. Scheduled reporting'])
 await idea(owner, 0).getByText('Weighted result 70%', { exact: true }).waitFor()
 await capture(owner, 'segment-ranking')

 await json(`/api/operator/accounts/${ideas[1].accountId}`, { name: 'Reporting account 2', internalOwnerId: ownerActor.id }, operator, 'PATCH')
 const selectedSegment = await segment.inputValue()
 const cardId = new URL(owner.url()).searchParams.get('scorecard')
 const cardPath = `${path}/${cardId}`
 const live = await json(`${cardPath}?segment=${selectedSegment}`, undefined, operator)
 assert.deepEqual(live.rows.map(row => row.title), ['Department exports', 'Scheduled reporting'])
 await segment.selectOption('')
 await idea(owner, 1).getByRole('heading', { name: '1. Department exports' }).waitFor()

 await owner.getByText('Revise scorecard', { exact: true }).click()
 const revise = owner.getByRole('form', { name: 'Revise scorecard' })
 await revise.getByRole('button', { name: 'Remove criterion 1' }).click()
 await revise.getByLabel('Criterion name', { exact: true }).fill('Implementation confidence')
 await revise.getByRole('button', { name: 'Start new revision' }).click()
 await owner.getByText('Revision 2 · Features', { exact: true }).waitFor()
 await peer.reload({ waitUntil: 'networkidle' })
 const history = idea(peer, 0)
 await history.getByText('Unscored', { exact: true }).waitFor()
 await history.getByText(`Earlier ratings · revision 1 · ${scorecardName}`, { exact: true }).click()
 await history.getByText('Maya Patel · 80%', { exact: true }).waitFor()
 await history.getByText(`${peerActor.label} (you) · 60%`, { exact: true }).waitFor()
 assert.equal(await history.getByText('Customer impact', { exact: true }).count(), 2)
 for (const input of ['5 / 5 · weight 3', '6 / 10 · weight 1']) await history.getByText(input, { exact: true }).waitFor()
 await capture(peer, 'earlier-ratings')
 await rate(peer, 0, [7])
 await history.getByText('Weighted result 70%', { exact: true }).waitFor()
 await history.getByText('Maya Patel · 80%', { exact: true }).waitFor()

 await send(cardPath, undefined, {}, 'GET', 401)
 for (const url of ['/api/public/requests', '/api/public/roadmap', '/api/public/releases', '/portal/feedback']) {
  const payload = await (await fetch(origin + url)).text()
  for (const value of [scorecardName, segmentName, 'Customer impact', 'Implementation confidence', 'Weighted result']) {
   assert.ok(!payload.includes(value), `${url} keeps ${value} private`)
  }
 }
})
