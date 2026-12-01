import assert from 'node:assert/strict'

const roadmapPath = '/api/operator/roadmap'
const viewsPath = `${roadmapPath}/views`
const savedName = 'Finance delivery outlook'
const viewNames = ['Status board', 'Now / Next / Later', 'Month timeline', 'Quarter timeline']

export async function verifySavedRoadmap({ runtime, origin, operator, json, send, pageFor, capture }) {
 const ownerId = await runtime.db.prepare('SELECT id FROM operators').first('id')
 const peerEmail = 'roadmap-peer@example.test'
 await send('/api/operator/settings/operators', { email: peerEmail }, operator, 'POST', 202)
 const invite = runtime.outbox.findLast(message => message.email === peerEmail)
 const confirmation = await send('/auth/confirm', { token: new URL(invite.url).searchParams.get('token') }, {}, 'POST', 303)
 const peer = { Cookie: confirmation.headers.get('set-cookie').split(';')[0] }
 await send('/api/auth/session', undefined, peer)
 const peerId = await runtime.db.prepare('SELECT id FROM operators WHERE email=?').bind(peerEmail).first('id')
 assert.ok(peerId && ownerId !== peerId)

 const now = new Date().toISOString()
 const today = (await json(roadmapPath, undefined, operator)).today
 const year = Number(today.slice(0, 4)), quarterMonth = Math.floor((Number(today.slice(5, 7)) - 1) / 3) * 3
 const date = offset => new Date(Date.UTC(year, quarterMonth + offset, 15)).toISOString().slice(0, 10)

 const hierarchy = async (kind, name, parentId) => (await json(
  `/api/operator/hierarchy/${kind}`, { name, ...(parentId ? { parentId } : {}) }, operator, 'POST', 201,
 )).id
 const product = await hierarchy('product', 'Harbor Platform')
 const otherProduct = await hierarchy('product', 'Other Product')
 const component = await hierarchy('component', 'Finance', product)
 const otherComponent = await hierarchy('component', 'Integrations', product)
 const outsideComponent = await hierarchy('component', 'Settings', otherProduct)
 const feature = await hierarchy('feature', 'Reports', component)
 const otherFeature = await hierarchy('feature', 'Connectors', otherComponent)
 const outsideFeature = await hierarchy('feature', 'Preferences', outsideComponent)

 const account = await json('/api/operator/accounts', { name: 'Harbor segment member', internalOwnerId: ownerId }, operator, 'POST', 201)
 const outsideAccount = await json('/api/operator/accounts', { name: 'Outside segment', internalOwnerId: peerId }, operator, 'POST', 201)
 const { id: segment } = await json('/api/operator/segments', {
  name: 'Harbor accounts', rule: { attribute: 'internalOwnerId', operator: 'equals', value: ownerId },
 }, operator, 'POST', 201)
 const tag = '01J00000000000000000000001', theme = 'Finance delivery theme'
 await runtime.db.prepare("INSERT INTO tags(id,name,created_at,updated_at) VALUES(?,'Finance tag',?,?)").bind(tag, now, now).run()
 async function evidence(accountId, tagged) {
  const id = (await json('/api/operator/evidence', {
   accountId, sourceType: 'interview', wording: 'Customers need predictable reporting.', observedAt: now,
  }, operator, 'POST', 201)).id
  if (tagged) await runtime.db.prepare('INSERT INTO evidence_tag_assignments(evidence_id,tag_id,created_at) VALUES(?,?,?)').bind(id, tag, now).run()
  return id
 }
 const taggedEvidence = await evidence(account.id, true)
 const untaggedEvidence = await evidence(account.id, false)
 const outsideEvidence = await evidence(outsideAccount.id, true)

 const expectedTitles = ['Reports this quarter', 'Exports in a release plan', 'Reporting later', 'Reporting with no date']
 const fixtures = [
  [expectedTitles[0], date(0).slice(0, 7), ownerId, feature, untaggedEvidence],
  [expectedTitles[1], null, ownerId, feature, taggedEvidence],
  [expectedTitles[2], date(6).slice(0, 4) + '-Q' + Math.ceil(Number(date(6).slice(5, 7)) / 3), ownerId, feature, taggedEvidence],
  [expectedTitles[3], 'After customer interviews', ownerId, feature, taggedEvidence],
  ['Other operator item', date(0), peerId, feature, taggedEvidence],
  ['Other theme item', date(0), ownerId, feature, taggedEvidence],
  ['Other segment item', date(0), ownerId, feature, outsideEvidence],
  ['Other component item', date(0), ownerId, otherFeature, taggedEvidence],
  ['Other product item', date(0), ownerId, outsideFeature, taggedEvidence],
 ]
 const ids = fixtures.map((_, index) => '01J0000000000000000000001' + index)
 for (const [index, [title, target, owner, linkedFeature, linkedEvidence]] of fixtures.entries()) {
  const id = ids[index]
  await runtime.db.batch([
   runtime.db.prepare(`INSERT INTO roadmap_items(id,slug,title,summary,status,owner_operator_id,target_window,created_at,updated_at)
    VALUES(?,?,?,'Private delivery context','planned',?,?,?,?)`).bind(id, id, title, owner, target, now, now),
   runtime.db.prepare('INSERT INTO roadmap_evidence_links(roadmap_item_id,evidence_id,created_at,updated_at) VALUES(?,?,?,?)').bind(id, linkedEvidence, now, now),
  ])
  await json(`/api/operator/hierarchy/feature/${linkedFeature}/link`, { kind: 'roadmap', targetId: id, linked: true }, operator, 'PUT')
  if (index !== 0) await json(`${roadmapPath}/${id}`, {
   title, summary: 'Private delivery context', ownerOperatorId: owner, targetWindow: target,
   theme: index === 5 ? 'Another delivery theme' : theme, evidenceIds: [linkedEvidence],
   deliveryNotes: null, confidence: null, accountImpact: null, decisionId: null, candidateBetId: null, publicTitle: null, publicSummary: null,
  }, operator, 'PATCH')
 }
 const plan = await json('/api/operator/release-planning', {
  name: 'Finance release plan', releaseDate: date(3), itemIds: [ids[1]],
 }, operator, 'POST', 201)

 const owner = await pageFor({ cookie: operator.Cookie })
 const load = href => owner.goto(origin + href, { waitUntil: 'networkidle' })
 await load('/app/roadmap?active=true&q=nonexistent-roadmap-item')
 await owner.getByRole('heading', { name: 'No active delivery items.', exact: true }).waitFor()
 const filteredOut = owner.getByRole('region', { name: 'Finance release plan', exact: true })
  .getByRole('link', { name: expectedTitles[1], exact: true })
 await filteredOut.click()
 await owner.waitForURL(url => url.searchParams.get('item') === ids[1])
 await owner.getByRole('region', { name: 'Roadmap items', exact: true }).locator(`#roadmap-item-${ids[1]}`).waitFor()
 await load('/app/roadmap')
 const firstCard = owner.locator(`#roadmap-item-${ids[0]}`)
 await firstCard.getByText('Edit, approve or move', { exact: true }).click()
 const edit = firstCard.getByRole('form', { name: 'Edit internal record', exact: true })
 await edit.getByRole('textbox', { name: 'Roadmap theme', exact: true }).fill(theme)
 await edit.getByRole('button', { name: 'Save', exact: true }).click()
 await firstCard.getByText(theme, { exact: true }).waitFor()

 const filters = { product, component, owner: ownerId, theme, segment }
 const sorted = values => [...values].sort()
 const selected = await json(`${roadmapPath}?${new URLSearchParams(filters)}`, undefined, operator)
 assert.deepEqual(sorted(selected.items.map(item => item.id)), sorted(ids.slice(0, 4)))
 for (const [key, index] of Object.entries({ product: 8, component: 7, owner: 4, theme: 5, segment: 6 })) {
  const page = await json(`${roadmapPath}?${new URLSearchParams({ [key]: filters[key] })}`, undefined, operator)
  assert.ok(page.items.some(item => item.id === ids[0]), `${key} includes the matching item`)
  assert.ok(!page.items.some(item => item.id === ids[index]), `${key} excludes its distinct control item`)
 }
 const tagged = await json(`${roadmapPath}?linkedTag=${tag}`, undefined, operator)
 assert.ok(tagged.items.some(item => item.id === ids[5]))
 assert.ok(!tagged.items.some(item => item.id === ids[0]))

 const filterForm = owner.locator('form').filter({ has: owner.getByRole('button', { name: 'Apply filters', exact: true }) })
 for (const [label, value] of Object.entries({ Product: product, Component: component, 'Roadmap owner': ownerId, Theme: theme, Segment: segment })) {
  await filterForm.getByRole('combobox', { name: label, exact: true }).selectOption(value)
 }
 await filterForm.getByRole('button', { name: 'Apply filters', exact: true }).click()
 const items = page => page.getByRole('region', { name: 'Roadmap items', exact: true })
 const card = (page, id) => items(page).locator(`#roadmap-item-${id}`)
 async function confirmSame(page, label) {
  await page.getByRole('link', { name: label, exact: true }).and(page.locator('[aria-current="true"]')).waitFor()
  for (const id of ids.slice(0, 4)) await card(page, id).waitFor()
  assert.deepEqual(sorted(await items(page).locator('[id^="roadmap-item-"]').evaluateAll(nodes => nodes.map(node => node.id))), sorted(ids.slice(0, 4).map(id => `roadmap-item-${id}`)))
 }
 await owner.waitForURL(url => url.searchParams.get('segment') === segment)
 for (const [index, label] of viewNames.entries()) {
  if (index) await owner.getByRole('link', { name: label, exact: true }).click()
  await confirmSame(owner, label)
  if (index === 1) {
   for (const [lane, item] of [['Now', 0], ['Next', 1], ['Later', 2], ['Later', 3]]) {
    await items(owner).getByRole('region', { name: lane, exact: true }).getByRole('heading', { name: expectedTitles[item], exact: true }).waitFor()
   }
  }
  if (index === 2) {
   const month = new Intl.DateTimeFormat('en', { month: 'long', year: 'numeric', timeZone: 'UTC' })
   await items(owner).getByRole('region', { name: month.format(new Date(date(0))), exact: true }).locator(`#roadmap-item-${ids[0]}`).waitFor()
   await items(owner).getByRole('region', { name: month.format(new Date(date(3))), exact: true }).locator(`#roadmap-item-${ids[1]}`).waitFor()
   // A same-page release edit must re-bucket the already mounted timeline.
   const release = owner.getByRole('region', { name: 'Finance release plan', exact: true })
   await release.getByText('Edit release plan', { exact: true }).click()
   await release.getByLabel('Release date', { exact: true }).fill(date(4))
   await release.getByRole('button', { name: 'Save plan', exact: true }).click()
   await items(owner).getByRole('region', { name: month.format(new Date(date(4))), exact: true }).locator(`#roadmap-item-${ids[1]}`).waitFor()
   assert.equal((await json('/api/operator/release-planning', undefined, operator)).plans.find(p => p.id === plan.id).releaseDate, date(4))
  }
  if (index >= 2) await items(owner).getByRole('region', { name: 'Unscheduled', exact: true }).locator(`#roadmap-item-${ids[3]}`).waitFor()
 }
 await owner.locator('summary').filter({ hasText: /^Saved roadmap views$/ }).click()
 const savedPanel = owner.locator('details').filter({ has: owner.locator('summary').filter({ hasText: /^Saved roadmap views$/ }) })
 const save = savedPanel.getByRole('form', { name: 'Save roadmap view', exact: true })
 await save.getByLabel('View name', { exact: true }).fill(savedName)
 await save.getByRole('button', { name: 'Save view', exact: true }).click()
 const savedLink = savedPanel.getByRole('link', { name: savedName, exact: true })
 await savedLink.click()
 const permalink = await owner.getByRole('link', { name: 'View link', exact: true }).getAttribute('href')
 assert.deepEqual([...new URL(permalink, origin).searchParams.keys()], ['view'])
 const savedQuery = new URL(permalink, origin).search
 const savedView = (await json(`${roadmapPath}${savedQuery}`, undefined, peer))
 assert.deepEqual(savedView.saved.name, savedName)
 const replay = await json(viewsPath, { name: savedName, definition: savedView.definition }, operator, 'POST', 201)
 assert.equal(replay.id, savedView.saved.id)
 await json(viewsPath, { name: savedName, definition: { layout: 'calendar' } }, operator, 'POST', 400)
 await json(viewsPath, { name: 'Foreign write', definition: {} }, { ...operator, Origin: 'https://foreign.example.test' }, 'POST', 403)
 assert.deepEqual((await json(viewsPath, undefined, peer)).saved, [savedView.saved])
 assert.equal((await send(`${roadmapPath}?view=01J00000000000000000000000`, undefined, operator, 'GET', 404)).status, 404)

 await runtime.restart()
 const colleague = await pageFor({ cookie: peer.Cookie })
 await colleague.setViewportSize({ width: 390, height: 844 })
 await colleague.goto(origin + permalink, { waitUntil: 'networkidle' })
 await confirmSame(colleague, 'Quarter timeline')
 await capture(colleague, 'shared-quarter-view', items(colleague))
 await capture(owner, 'saved-quarter-view', items(owner))

 const baseline = (await json(`${roadmapPath}/${ids[1]}/context`, undefined, peer)).transitions
 await card(colleague, ids[1]).getByText('Edit, approve or move', { exact: true }).click()
 const move = card(colleague, ids[1]).getByRole('form', { name: 'Move roadmap item', exact: true })
 await move.getByLabel('New status', { exact: true }).selectOption('in_progress')
 const reason = 'Release work has started.'
 await move.getByLabel('Reason', { exact: true }).fill(reason)
 const moved = await Promise.all([
  colleague.waitForResponse(response => response.request().method() === 'POST' && response.url().endsWith(`/${ids[1]}/move`)),
  move.getByRole('button', { name: 'Record move', exact: true }).click(),
 ])
 assert.equal(moved[0].status(), 200)
 await colleague.getByRole('link', { name: 'Status board', exact: true }).click()
 await confirmSame(colleague, 'Status board')
 await items(colleague).getByRole('region', { name: 'In progress', exact: true }).locator(`#roadmap-item-${ids[1]}`).waitFor()
 const updated = (await json(`${roadmapPath}/${ids[1]}/context`, undefined, peer)).transitions
 assert.equal(updated.length, baseline.length + 1)
 assert.deepEqual({ from: updated.at(-1).from_status, to: updated.at(-1).to_status, reason: updated.at(-1).reason, actor: updated.at(-1).actor_operator_id },
  { from: 'planned', to: 'in_progress', reason, actor: peerId })

 const visitor = await pageFor()
 await visitor.goto(origin + permalink, { waitUntil: 'networkidle' })
 assert.equal(new URL(visitor.url()).pathname, '/signin')
 await send(viewsPath, undefined, {}, 'GET', 401)
 await send(`${roadmapPath}${savedQuery}`, undefined, {}, 'GET', 401)
 await send(viewsPath, { name: 'Unsigned save', definition: {} }, {}, 'POST', 401)
 for (const path of ['/api/public/roadmap', '/portal/roadmap']) {
  const content = await (await fetch(origin + path)).text()
  for (const marker of [savedName, theme, tag, segment, expectedTitles[0], 'Private delivery context']) assert.ok(!content.includes(marker))
 }
}
