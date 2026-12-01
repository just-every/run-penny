import assert from 'node:assert/strict'
import { moderationJourney } from './moderation-runtime.mjs'

await moderationJourney('person-profile', async ({ origin, operator, json, person, pageFor }) => {
  const displayName = 'Northwind Profile Fixture'
  const email = 'person-profile@example.test'
  const identity = await person(email, displayName)
  const requester = { Authorization: `Bearer ${identity.token}` }
  const postTitle = 'Schedule monthly finance exports'
  await json('/api/public/requests', {
    title: postTitle, description: 'Our finance team needs this workflow.',
    boardSlug: 'finance', idempotencyKey: crypto.randomUUID(),
  }, requester, 'POST', 201)

  const page = await pageFor({ cookie: operator.Cookie })
  await page.goto(origin + '/app/search?q=' + encodeURIComponent(email))
  const profileLink = page.getByRole('link', { name: displayName, exact: true })
  const profilePath = await profileLink.getAttribute('href')
  assert.match(profilePath, /^\/app\/requesters\/[^/]+$/)
  await profileLink.click()
  await page.waitForURL(origin + profilePath)
  await page.getByRole('heading', { name: displayName, exact: true }).waitFor()
  await page.getByRole('link', { name: postTitle, exact: true }).waitFor()

  const portal = await pageFor({ token: identity.token })
  const denied = await portal.goto(origin + profilePath)
  assert.equal(denied.status(), 404)
  assert.doesNotMatch(await denied.text(), /Northwind Profile Fixture|person-profile@example.test/)
})
