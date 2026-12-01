import assert from 'node:assert/strict'
import { expect } from '@playwright/test'

const feed = '/api/public/widget/releases'
const publicNote = { title: 'Dashboard refresh', body: 'Dashboards now load the latest figures.' }
const privateNote = { title: 'Early access to bulk export', body: 'The segment can now preview bulk export.' }
const hiddenNote = { title: 'A future billing screen', body: 'Draft billing details.' }

function signed(identity) {
  return { 'X-Penny-Identity': identity.claims, 'X-Penny-Identity-Signature': identity.signature }
}

export async function prepareWidgetChangelog({ api, operator, origin, identity, outsider, browser, width }) {
  for (const person of [identity, outsider]) {
    await api('/api/public/identity/host', { headers: signed(person), body: {} })
  }
  const { operators } = await (await api('/api/operator/releases/options', { headers: operator })).json()
  const owner = operators[0].id
  const { items: accounts } = await (await api('/api/operator/accounts', { headers: operator })).json()
  const matching = accounts.find(account => account.name === 'Preview product account')
  const other = accounts.find(account => account.name === 'General product account')
  assert.ok(matching && other)
  const assign = (account, internalOwnerId) => api('/api/operator/accounts/' + account.id, {
    headers: operator, method: 'PATCH', body: { name: account.name, internalOwnerId },
  })
  await assign(matching, owner)
  const segmentName = 'Preview customers'
  const segment = await (await api('/api/operator/segments', {
    headers: operator, body: { name: segmentName, rule: { attribute: 'internalOwnerId', operator: 'equals', value: owner } }, status: 201,
  })).json()
  const releaseInput = {
    releaseType: 'new', tagIds: [], targetIds: [], notifySubscribers: false,
    authorOperatorId: owner, publicationDate: new Date().toISOString().slice(0, 10),
  }
  const create = async note => (await api('/api/operator/releases', {
    headers: operator, body: { ...releaseInput, ...note }, status: 201,
  })).json()
  const publish = release => api('/api/operator/releases/' + release.slug + '/publish', { headers: operator, body: {} })
  const publicRelease = await create(publicNote)
  const draft = await create({ ...hiddenNote, widgetSegmentId: segment.id })
  await publish(publicRelease)
  // Give an eligible subscriber a permission to expose any accidental targeted mail.
  await api('/api/public/updates/subscription', { headers: signed(identity), method: 'PATCH', body: { subscribed: true } })
  await api('/api/operator/releases', {
    headers: operator, body: { ...releaseInput, ...privateNote, widgetSegmentId: segment.id, notifySubscribers: true }, status: 422,
  })

  const ownerContext = await browser.newContext({ viewport: { width, height: 900 } })
  let targeted
  try {
    const [name, ...value] = operator.Cookie.split('=')
    await ownerContext.addCookies([{ name, value: value.join('='), url: origin }])
    const page = await ownerContext.newPage()
    await page.goto(origin + '/app/releases')
    await page.getByLabel('Title', { exact: true }).fill(privateNote.title)
    await page.getByLabel('Body', { exact: true }).fill(privateNote.body)
    await page.getByLabel('Announcement audience').selectOption({ label: segmentName + ' (widget only)' })
    await expect(page.getByRole('checkbox', { name: 'Notify subscribers' })).toHaveCount(0)
    const [saved] = await Promise.all([
      page.waitForResponse(response => response.url() === origin + '/api/operator/releases' && response.request().method() === 'POST'),
      page.getByRole('button', { name: 'Save draft' }).click(),
    ])
    assert.equal(saved.status(), 201, await saved.text())
    targeted = await saved.json()
  } finally {
    await ownerContext.close()
  }

  // Approved images use the same audience test as the notes, even when their path is known.
  const attachments = '/api/operator/releases/' + targeted.slug + '/attachments'
  const form = new FormData()
  const imageBytes = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aXXkAAAAASUVORK5CYII=', 'base64')
  form.set('file', new File([imageBytes], 'preview.png', { type: 'image/png' }))
  const uploaded = await fetch(origin + attachments, { method: 'POST', headers: { Origin: origin, Connection: 'close', ...operator }, body: form })
  assert.equal(uploaded.status, 201, await uploaded.clone().text())
  const media = await uploaded.json()
  await api(attachments + '/' + media.id + '/approve', { headers: operator, body: {} })
  const privatePath = '/api/operator/releases/' + targeted.slug
  await api(privatePath, {
    headers: operator, method: 'PATCH',
    body: { ...releaseInput, ...privateNote, body: privateNote.body + '\n\n![Export preview](' + media.url + ')' },
  })
  const release = await (await api(privatePath, { headers: operator })).json()
  assert.equal(release.widgetSegmentId, segment.id, 'an edit omitting audience preserves the private scope')
  await publish(targeted)
  const published = await (await api(privatePath, { headers: operator })).json()
  assert.equal(published.recipientSnapshotCount, 0)
  assert.equal(published.deliveryCounts.queued, 0)
  for (const path of ['/api/public/releases', '/portal/updates']) {
    const contents = await (await api(path)).text()
    assert.ok(contents.includes(publicNote.title))
    for (const marker of [privateNote.title, privateNote.body, hiddenNote.title, segmentName, segment.id]) assert.ok(!contents.includes(marker))
  }
  await api('/api/public/releases/' + targeted.slug, { status: 404 })
  await api('/portal/updates/' + targeted.slug, { status: 404 })
  await api(media.url, { status: 404 })
  await api(attachments + '/' + media.id, { status: 401 })
  const ownerImage = await api(attachments + '/' + media.id, { headers: operator })
  assert.deepEqual(Buffer.from(await ownerImage.arrayBuffer()), imageBytes)
  return { targeted, draft, publicRelease, privatePath, media, assignOutsider: () => assign(other, owner) }
}

export async function proveWidgetChangelog({ api, operator, widget, frame, audit, fixture, identity, outsider, openVisitor }) {
  const { targeted, draft, publicRelease, privatePath, media, assignOutsider } = fixture
  const tab = widget.getByRole('button', { name: /^What’s new/ })
  await expect(tab).toHaveAccessibleName('What’s new, 2 unread')
  await tab.click()
  await expect(widget.getByRole('button', { name: publicNote.title })).toBeVisible()
  await expect(widget.getByRole('button', { name: privateNote.title })).toBeVisible()
  await expect(widget.getByText(hiddenNote.title)).toHaveCount(0)
  await expect(tab).toHaveAccessibleName('What’s new')
  await widget.getByRole('button', { name: publicNote.title }).click()
  await expect(widget.getByText(publicNote.body)).toBeVisible()
  await expect(widget.getByRole('link', { name: 'Open release on the changelog' })).toHaveAttribute('href', '/portal/updates/' + publicRelease.slug)
  await widget.getByRole('button', { name: 'All updates' }).click()
  await widget.getByRole('button', { name: privateNote.title }).click()
  await expect(widget.getByText(privateNote.body)).toBeVisible()
  await expect(widget.getByRole('img', { name: 'Export preview' })).toBeVisible()
  await expect.poll(() => widget.getByRole('img', { name: 'Export preview' }).evaluate(image => image.naturalWidth)).toBeGreaterThan(0)
  await expect(widget.getByRole('link', { name: 'Open release on the changelog' })).toHaveCount(0)
  const helpful = widget.getByRole('button', { name: 'Helpful', exact: true })
  await helpful.click()
  await expect(helpful).toHaveAttribute('aria-pressed', 'true')
  await audit(frame)
  await widget.getByRole('button', { name: 'All feedback' }).click()

  const privateRelease = feed + '/' + targeted.slug
  const matching = signed(identity), nonmatching = signed(outsider)
  const personalFeed = await api(feed, { headers: matching })
  assert.equal(personalFeed.headers.get('cache-control'), 'no-store')
  assert.deepEqual((await personalFeed.json()).map(entry => [entry.slug, entry.unread]).sort(), [[publicRelease.slug, false], [targeted.slug, false]].sort())
  assert.equal((await (await api(privateRelease, { headers: matching })).json()).reaction, 'helpful')
  assert.deepEqual((await (await api(privatePath, { headers: operator })).json()).reactionCounts, { helpful: 1 })
  await api(feed + '/' + draft.slug, { headers: matching, status: 404 })
  await api(privateRelease, { headers: { ...matching, 'X-Penny-Identity-Signature': 'forged' }, status: 401 })
  await api(privateRelease + '/reaction', {
    headers: { ...matching, Origin: 'https://foreign.example.test' }, method: 'PUT', body: { reaction: 'love' }, status: 403,
  })

  for (const [mode, headers] of [['anonymous', {}], ['outsider', nonmatching]]) {
    const visitor = await openVisitor(mode)
    try {
      await visitor.widget.getByRole('button', { name: /^What’s new/ }).click()
      await expect(visitor.widget.getByRole('button', { name: publicNote.title })).toBeVisible()
      await expect(visitor.widget.getByText(privateNote.title)).toHaveCount(0)
      await expect(visitor.widget.getByText(hiddenNote.title)).toHaveCount(0)
    } finally {
      await visitor.close()
    }
    await api(privateRelease, { headers, status: 404 })
    await api(privateRelease + '/attachments/' + media.id, { headers, status: 404 })
    await api(privateRelease + '/reaction', {
      headers, method: 'PUT', body: { reaction: 'love' }, status: mode === 'anonymous' ? 401 : 404,
    })
  }

  await api(feed + '/seen', { headers: nonmatching, body: { slugs: [targeted.slug, draft.slug] } })
  await assignOutsider()
  const admitted = await (await api(feed, { headers: nonmatching })).json()
  assert.deepEqual(admitted.map(entry => entry.slug).sort(), [publicRelease.slug, targeted.slug].sort())
  assert.equal(admitted.find(entry => entry.slug === targeted.slug).unread, true)
  assert.equal((await (await api(privateRelease, { headers: nonmatching })).json()).reaction, null)

  const visitor = await openVisitor('matching')
  try {
    const visitorTab = visitor.widget.getByRole('button', { name: /^What’s new/ })
    await expect(visitorTab).toHaveAccessibleName('What’s new')
    await visitorTab.click()
    await expect(visitor.widget.getByRole('button', { name: privateNote.title })).toBeVisible()
    await expect(visitorTab).toHaveAccessibleName('What’s new')
    await visitor.widget.getByRole('button', { name: privateNote.title }).click()
    const reaction = visitor.widget.getByRole('button', { name: 'Helpful', exact: true })
    await expect(reaction).toHaveAttribute('aria-pressed', 'true')
    await reaction.click()
    await expect(reaction).toHaveAttribute('aria-pressed', 'false')
  } finally {
    await visitor.close()
  }
  assert.deepEqual((await (await api(privatePath, { headers: operator })).json()).reactionCounts, {})
}
