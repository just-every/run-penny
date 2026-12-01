import assert from 'node:assert/strict'
import { moderationJourney } from './moderation-runtime.mjs'

await moderationJourney('request-takedown', async ({ origin, operator, json, person, pageFor, capture }) => {
  const identity = await person('takedown@example.test', 'Eli Wong')
  const auth = { Authorization: `Bearer ${identity.token}` }
  const title = 'Keep the finance export on schedule'
  const reason = 'Please submit the private details through support.'
  const { slug } = await json('/api/public/requests', {
    title, description: 'Finance exports need a daily schedule.', boardSlug: 'finance', idempotencyKey: crypto.randomUUID(),
  }, auth, 'POST', 201)
  await json(`/api/operator/moderation/${slug}`, { verdict: 'approved', title, description: 'Finance exports need a daily schedule.', boardSlug: 'finance', displayName: 'Eli Wong' }, operator)
  const owner = await pageFor({ cookie: operator.Cookie })
  const visitor = await pageFor()
  const author = await pageFor({ token: identity.token })
  const url = origin + `/portal/feedback/${slug}`
  const card = owner.locator(`#request-${slug}`)
  const disclosure = card.getByText('Discussion, status and request controls', { exact: true })
  const openControls = async name => {
    const button = card.getByRole('button', { name, exact: true })
    if (!await button.isVisible()) await disclosure.click()
    await button.waitFor()
    return button
  }
  await owner.goto(origin + '/app/moderation', { waitUntil: 'networkidle' })
  assert.equal((await visitor.goto(url)).status(), 200)
  const remove = await openControls('Remove from portal')
  await card.getByLabel('Removal reason').fill(reason)
  await capture(owner, 'remove-control')
  await remove.click()

  const restore = await openControls('Restore to portal')
  await card.getByText(reason, { exact: true }).waitFor()
  assert.equal((await visitor.reload()).status(), 404)
  await author.goto(origin + '/portal/feedback/activity')
  await author.getByText(`Reason: ${reason}`, { exact: true }).waitFor()
  assert.equal(await author.getByRole('link', { name: 'View published feedback' }).count(), 0)
  await capture(author, 'author-removal')
  await capture(owner, 'restore-control')
  await restore.click()
  const removeAgain = await openControls('Remove from portal')
  assert.equal((await visitor.reload()).status(), 200)
  await visitor.getByRole('heading', { name: title }).waitFor()
  await card.getByLabel('Removal reason').fill(reason)
  await removeAgain.click()

  const permanentlyDelete = await openControls('Permanently delete request')
  await card.getByRole('checkbox', { name: /Permanently erase/ }).check()
  await permanentlyDelete.click()
  await card.waitFor({ state: 'detached' })
  assert.equal((await visitor.reload()).status(), 404)
}, { widths: [1440, 390] })
