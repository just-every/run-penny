import assert from 'node:assert/strict'
import { moderationJourney } from './moderation-runtime.mjs'

// PRIO-003. Equal totals can hide very different reasons for an account to appear.
export async function checkDemand({runtime, origin, operator, json, pageFor, capture}) {
  const mailBefore = runtime.outbox.length
  const api = (path, body, method, status) => json('/api/operator/' + path, body, operator, method, status)
  const create = (path, body) => api(path, body, 'POST', 201)
  const view = await create('prioritisation', {name:'One engineering slot', entity:'features', shared:true})
  const read = () => api('prioritisation/' + view.id)
  const {ownerId} = await read()
  const product = await create('hierarchy/product', {name:'Ledger Finch'})
  const component = await create('hierarchy/component', {name:'Month end', parentId:product.id})
  const feature = name => create('hierarchy/feature', {name, parentId:component.id})
  const exports = await feature('Scheduled exports'), warnings = await feature('Duplicate warnings')
  async function request(title, parent) {
    const r = await create('requests', {title, description:'Reduce manual checks', boardSlug:'finance'})
    await api('requests/' + r.slug + '/moderate', {verdict:'approved', notifyAuthor:false})
    await api('hierarchy/feature/' + parent.id + '/link', {kind:'request', targetId:r.id, linked:true}, 'PUT')
    return r
  }
  const weekly = await request('Weekly CSV', exports), dates = await request('Export by local date', exports)
  const warning = await request('Flag duplicate invoices', warnings)
  const companies = []
  for (const name of ['Amber Mill','Birch Mill','Cedar Mill','Elm Mill']) {
    companies.push((await create('accounts', {name, internalOwnerId:ownerId})).id)
  }
  const vote = (r, who) => api('requests/' + r.slug + '/proxy-votes', {...who, source:'Workshop'})
  for (const [i, account] of [0,0,0,1,2,3].entries()) {
    const {requesterId} = await vote(account ? warning : weekly, {contact:{displayName:'Participant ' + i}})
    // Seed only the person-to-account links, as in product-hierarchy.mjs.
    await runtime.db.prepare('INSERT INTO requester_account_links(requester_id,account_id,created_at) VALUES(?,?,?)')
      .bind(requesterId, companies[account], new Date().toISOString()).run()
    if (i===0) await vote(dates, {requesterId})
  }
  const note = (accountId, wording, requests, stance='supporting') => create('evidence', {
    accountId, wording, sourceType:'interview', observedAt:'2026-11-03T10:00:00Z',
    requestLinks:requests.map(({id}) => ({id, stance})),
  })
  const shared = await note(companies[0], 'We export weekly.', [weekly, dates])
  const unassigned = await note(null, 'Both would help.', [weekly, warning])
  for (const id of companies.slice(1)) await note(id, 'Warn us about repeated invoices.', [warning])
  const duplicate = 'requests/' + dates.slug
  await api(duplicate + '/merge', {targetSlug:weekly.slug, reviewedTargetId:weekly.id, notifySubscribers:false})
  const row = async id => (await read()).rows.find(r => r.id===id)
  const merged = await row(exports.id)
  assert.partialDeepStrictEqual(merged, {requestVotes:3, votes:3, accounts:1, evidence:2})
  await api('evidence/' + shared.id + '/wording', {expectedVersionId:shared.versionId, wording:'We export each Monday.'}, 'PATCH')
  assert.deepEqual(await row(exports.id), merged)
  await api(duplicate + '/unmerge', {})
  const objection = await note(companies[1], 'Weekly files go stale.', [weekly], 'contradicting')
  await note(companies[2], 'Avoid automatic exports.', [weekly], 'contradicting')

  const equal = {votes:3, accounts:3, evidence:4, supportingWithoutAccount:1, score:null,
    inputs:{reach:3, votes:3, accounts:3, evidence:4}}
  const concentrated = await row(exports.id)
  assert.partialDeepStrictEqual(concentrated, {...equal, requestVotes:4, voterAccounts:1, accountsWithVoteOrSupport:1,
    supportingEvidence:2, supportingEvidenceAccounts:1, contradictingEvidence:2, contradictingEvidenceAccounts:2})
  assert.partialDeepStrictEqual(await row(warnings.id), {...equal, requestVotes:3, voterAccounts:3, accountsWithVoteOrSupport:3,
    supportingEvidence:4, supportingEvidenceAccounts:3, contradictingEvidence:0})
  const requests = await api('prioritisation/rows?entity=requests')
  assert.partialDeepStrictEqual(requests.find(r => r.id===weekly.id), {requestVotes:3, voterAccounts:1, supportingEvidence:2, contradictingEvidence:2})

  const page = await pageFor({cookie:operator.Cookie})
  await page.goto(origin + '/app/prioritisation?view=' + view.id, {waitUntil:'networkidle'})
  const card = page.getByRole('listitem').filter({has:page.getByRole('heading', {name:/Scheduled exports/})})
  const demand = await card.innerText()
  assert.match(demand, /4 votes from 3 voters/)
  assert.match(demand, /1 of 3 linked accounts/)
  assert.match(demand, /Supporting evidence\s+2 items.*1 linked account/)
  assert.match(demand, /Contradicting evidence\s+2 items.*2 linked accounts/)
  await capture(page, 'demand-breakdown', card)
  const mark = stance => api('evidence/' + objection.id + '/links', {target:'request', targetId:weekly.id, stance}, 'PUT')
  await mark('supporting')
  assert.partialDeepStrictEqual(await row(exports.id), {...equal, accountsWithVoteOrSupport:2, supportingEvidence:3, contradictingEvidence:1})
  await page.setViewportSize({width:390, height:844})
  await page.reload({waitUntil:'networkidle'})
  assert.match(await card.innerText(), /2 of 3 linked accounts/)
  await mark('contradicting')
  // One item can support one request and contradict another in the same feature.
  const link = {target:'request', targetId:dates.id, stance:'contradicting'}
  await api('evidence/' + unassigned.id + '/links', link, 'PUT')
  assert.partialDeepStrictEqual(await row(exports.id), {...equal, evidenceWithoutAccount:1, contradictingEvidence:3, contradictingWithoutAccount:1})
  await page.reload({waitUntil:'networkidle'})
  await capture(page, 'mixed-evidence', card)
  await api('evidence/' + unassigned.id + '/links', link, 'DELETE')
  assert.deepEqual(await row(exports.id), concentrated)
  for (const {slug} of [weekly, warning]) {
    const posted = await json('/api/public/requests/' + slug)
    assert.equal(posted.voteCount, 3)
    assert.doesNotMatch(JSON.stringify(posted), /voterAccounts|accountsWithVoteOrSupport|supportingEvidence|contradictingEvidence|Amber Mill|Weekly files go stale/)
  }
  assert.equal(runtime.outbox.length, mailBefore)
}

if (import.meta.main) await moderationJourney('prioritisation-demand', checkDemand)
