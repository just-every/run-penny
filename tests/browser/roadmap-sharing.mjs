import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { moderationJourney } from './moderation-runtime.mjs'

await moderationJourney('roadmap-sharing', async ({ runtime, origin, operator, send, pageFor, capture }) => {
  const title = 'Monthly reports for finance'
  const summary = 'Keep past reports available.'
  const privateReview = 'Private decision review for an unrelated negotiation'
  const privateFields = ['Private quarterly renewal forecast', 'Private handoff and delivery notes']
  const stamp = new Date().toISOString()
  const insert = runtime.db.prepare(`
    INSERT INTO roadmap_items(id,slug,title,summary,status,account_impact,delivery_notes,created_at,updated_at)
    VALUES(?,?,?,?,?,?,?,?,?)
  `)
  await runtime.db.batch([
    insert.bind('monthly-reports', 'monthly-reports', title, summary, 'planned', ...privateFields, stamp, stamp),
    insert.bind('shipped-reports', 'shipped-reports', 'Shipped finance reports', 'Already shipped.', 'shipped', ...privateFields, stamp, stamp),
    insert.bind('other-work', 'other-work', 'Other planned work', 'Outside search.', 'planned', ...privateFields, stamp, stamp),
  ])
  const decision = await (await send('/api/operator/decisions', { question: privateReview }, operator, 'POST', 201)).json()
  await runtime.db.prepare(`
    INSERT INTO decision_review_notifications(id,decision_id,owner_operator_id,review_generation,review_at,state,next_attempt_at,created_at,updated_at)
    SELECT ?,?,id,1,?,'accepted',?,?,? FROM operators WHERE email='owner@penny.invalid'
  `).bind('private-review', decision.id, stamp, stamp, stamp, stamp).run()

  const owner = await pageFor({ cookie: operator.Cookie })
  const editorDocument = await owner.goto(origin + '/app/roadmap?updatesQ=unrelated', { waitUntil: 'networkidle' })
  assert.ok((await editorDocument.text()).includes(privateReview), 'editor includes the owner’s decision reminder')
  await owner.getByRole('textbox', { name: 'Search', exact: true }).fill('reports')
  await owner.getByLabel(/^Stage/).selectOption('planned')
  await owner.getByRole('button', { name: 'Apply filters', exact: true }).click()
  await owner.waitForURL(url => url.searchParams.get('q') === 'reports' && url.searchParams.get('status') === 'planned')
  await owner.getByRole('status').filter({ hasText: /^1 result/ }).waitFor()
  const editorDownload = await owner.getByRole('link', { name: 'Download page CSV' }).getAttribute('href')
  const shareLink = owner.getByRole('link', { name: 'Share read-only view' })
  await shareLink.click()
  await owner.getByRole('heading', { name: 'Shared roadmap' }).waitFor()
  const shareUrl = new URL(owner.url())
  assert.equal(shareUrl.searchParams.get('q'), 'reports')
  assert.equal(shareUrl.searchParams.get('status'), 'planned')
  assert.equal(shareUrl.searchParams.has('updatesQ'), false)
  assert.equal(new URL(editorDownload, origin).search, shareUrl.search)
  for (const path of [shareUrl.pathname, '/app/roadmap/SHARE', '/app/roadmap/%73hare']) {
    const sharedOwnerDocument = await owner.goto(origin + path + shareUrl.search, { waitUntil: 'networkidle' })
    assert.equal(sharedOwnerDocument.status(), 200)
    const items = owner.getByRole('list', { name: 'Roadmap items' })
    assert.deepEqual(await items.getByRole('heading').allTextContents(), [title])
    assert.ok(!(await sharedOwnerDocument.text()).includes(privateReview), 'shared document omits the owner’s decision reminder')
    assert.equal(await owner.getByRole('region', { name: 'Your mentions' }).count(), 0)
  }

  const email = 'roadmap-teammate@example.test'
  await send('/api/operator/settings/operators', { email }, operator, 'POST', 202)
  const invite = runtime.outbox.findLast(message => message.email === email)
  assert.ok(invite)
  const teammate = await pageFor()
  await teammate.goto(invite.url)
  await teammate.getByRole('button', { name: 'Confirm', exact: true }).click()
  await teammate.waitForURL(url => url.pathname.startsWith('/app'))
  const document = await teammate.goto(shareUrl.href, { waitUntil: 'networkidle' })
  assert.match(document.headers()['cache-control'], /private, no-store/)
  const list = teammate.getByRole('list', { name: 'Roadmap items' })
  assert.deepEqual(await list.getByRole('heading').allTextContents(), [title])
  await list.getByText(summary, { exact: true }).waitFor()
  await list.getByText('Planned', { exact: true }).waitFor()
  assert.equal(await teammate.getByText('Edit, approve or move', { exact: true }).count(), 0)
  const html = await document.text()
  for (const value of [...privateFields, 'accountImpact', 'deliveryNotes', 'Other planned work', 'Shipped finance reports']) {
    assert.ok(!html.includes(value), `shared document omitted ${value}`)
  }
  await teammate.context().grantPermissions(['clipboard-read', 'clipboard-write'], { origin })
  await teammate.getByRole('button', { name: 'Copy share link' }).click()
  await teammate.getByText('Link copied.', { exact: true }).waitFor()
  assert.equal(await teammate.evaluate(() => navigator.clipboard.readText()), shareUrl.href)

  const [download] = await Promise.all([
    teammate.waitForEvent('download'),
    teammate.getByRole('link', { name: 'Download page CSV' }).click(),
  ])
  const csv = await readFile(await download.path(), 'utf8')
  assert.equal(download.suggestedFilename(), 'penny-roadmap.csv')
  assert.deepEqual(csv.trim().split('\r\n'), ['"title","summary","status"', `"${title}","${summary}","planned"`])

  await capture(teammate, 'shared-roadmap')
  await teammate.setViewportSize({ width: 390, height: 844 })
  await capture(teammate, 'shared-roadmap')
  const visitor = await pageFor()
  await visitor.goto(shareUrl.href)
  await visitor.waitForURL(url => url.pathname === '/signin')
  assert.equal(await visitor.getByText(title, { exact: true }).count(), 0)
})
