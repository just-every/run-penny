import assert from 'node:assert/strict'
import { chromium, expect } from '@playwright/test'
import { browserOptions } from './browser-options.mjs'
import { requesterAuth } from './requester-auth.mjs'
import { manifest, shot } from './requester-evidence.mjs'

const browser = await chromium.launch(browserOptions())
const pageErrors = [], checks = []
let runtime
try {
  const harness = await requesterAuth(browser)
  runtime = harness.runtime
  const { api, origin } = harness
  for (const width of [1440, 390]) {
    const operator = await harness.operator(width)
    const review = operator.page, board = `moderation-${width}`
    await api('/api/operator/boards', { slug: board, name: `Feedback ${width}`, visibility: 'public', moderationMode: 'hold' }, review.request)
    await harness.explicitConsentBoard(board, review.request)
    const requester = await harness.requester(width, `moderation-${width}@example.test`)
    const guest = await browser.newContext({ viewport: { width, height: 1000 } })
    const publicPage = await guest.newPage(), page = requester.page
    for (const observed of [page, review, publicPage]) observed.on('pageerror', error => pageErrors.push(error.message))
    await review.goto(origin + '/app/settings')
    const settings = review.locator(`a[href="/portal/feedback?board=${board}"]`).locator('xpath=../../..')
    await expect(settings.getByLabel('Moderation policy')).toHaveValue('hold')
    await settings.getByText('Feedback moderation', { exact: true }).click()
    await settings.getByLabel('Moderation policy').selectOption('auto_publish')
    await settings.getByRole('button', { name: 'Save moderation policy' }).click()
    await settings.getByRole('status').filter({ hasText: 'Feedback moderation saved.' }).waitFor()
    await shot(review, 'moderation-settings', width)

    async function submit(title, file) {
      await page.goto(origin + '/portal/feedback/new')
      await page.getByLabel('Title', { exact: true }).fill(title)
      await page.getByLabel('Problem description', { exact: true }).fill('The reporting workflow needs this change.')
      await page.locator('select[name=board]').selectOption(board)
      if (file) await page.getByLabel('Attachment (optional)').setInputFiles(file)
      const response = page.waitForResponse(response => response.url() === origin + '/api/public/requests' && response.request().method() === 'POST')
      await page.getByRole('button', { name: 'Submit feedback', exact: true }).click()
      const result = await response
      assert.equal(result.status(), 201, await result.text())
      return result.json()
    }

    const title = `New reporting workflow ${width}`
    const post = await submit(title)
    await page.getByRole('heading', { name: 'Feedback is published' }).waitFor()
    await page.getByRole('link', { name: 'View published feedback' }).click()
    await page.getByRole('heading', { name: title }).waitFor()
    await expect(page.getByText('Open', { exact: true })).toBeVisible()
    const url = page.url()
    const comment = `A second reporting use case ${width}`
    await page.getByLabel('Add a comment').fill(comment)
    await page.getByRole('button', { name: 'Post comment' }).click()
    await page.getByRole('status').filter({ hasText: 'Your comment is published.' }).waitFor()
    await expect(page.getByText(comment, { exact: true })).toBeVisible()
    await publicPage.goto(url)
    await expect(publicPage.getByRole('heading', { name: title })).toBeVisible()
    await expect(publicPage.getByText(comment, { exact: true })).toBeVisible()
    await expect(publicPage.getByText('Not screened', { exact: false })).toHaveCount(0)
    await shot(publicPage, 'public-feedback', width)

    const editedTitle = `Updated reporting workflow ${width}`, editedComment = `Updated use case ${width}`
    await page.goto(origin + '/portal/feedback/activity')
    const requestEdit = page.locator('details').filter({ hasText: 'Edit request' })
    await requestEdit.getByText('Edit request', { exact: true }).click()
    await requestEdit.getByLabel('Title', { exact: true }).fill(editedTitle)
    await requestEdit.getByRole('button', { name:'Save request edit' }).click()
    await expect(page.getByRole('heading', { name: editedTitle, exact: true }).first()).toBeVisible()
    await page.getByRole('textbox', { name: /^Edit comment\b/ }).fill(editedComment)
    await page.getByRole('button', { name:'Save comment edit' }).click()
    await expect(page.getByText(editedComment, { exact: true }).first()).toBeVisible()
    await publicPage.reload()
    await expect(publicPage.getByRole('heading', { name: editedTitle, exact: true })).toBeVisible()
    await expect(publicPage.getByText(editedComment, { exact: true })).toBeVisible()
    await expect(publicPage.getByText(comment, { exact: true })).toHaveCount(0)

    const imageTitle = `Screenshot of a reporting issue ${width}`
    const imageBytes = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aG9sAAAAASUVORK5CYII=', 'base64')
    const image = await submit(imageTitle, { name: 'report.png', mimeType: 'image/png', buffer: imageBytes })
    assert.equal(image.moderationState, 'approved')
    await page.getByRole('link', { name: 'View published feedback' }).click()
    await page.getByRole('heading', { name: imageTitle }).waitFor()
    const imageDetail = await (await api(`/api/public/requests/${image.slug}`)).json()
    assert.equal(imageDetail.attachments.length, 1)
    const original = await publicPage.request.get(origin + `/api/public/attachments/${imageDetail.attachments[0].id}`)
    assert.equal(original.status(), 200)
    assert.deepEqual(await original.body(), imageBytes)

    const pdfTitle = `Private PDF submission ${width}`
    const pdf = await submit(pdfTitle, { name: 'private.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.7 synthetic document') })
    assert.equal(pdf.moderationState, 'awaiting_review')
    await page.getByRole('heading', { name: 'Feedback is awaiting review' }).waitFor()
    assert.equal((await publicPage.request.get(origin + `/portal/feedback/${pdf.slug}`)).status(), 404)
    assert.equal((await publicPage.request.get(origin + `/api/public/requests/${pdf.slug}`)).status(), 404)
    assert.ok(!(await (await api(`/api/public/requests?board=${board}`)).json()).some(item => item.slug === pdf.slug))

    await review.goto(origin + '/app/moderation')
    const held = review.locator('article').filter({ has: review.getByRole('heading', { name: pdfTitle, exact: true }) }).last()
    await expect(held.getByText('The submission includes a file that requires review.')).toBeVisible()
    await expect(held.getByRole('button', { name: 'Approve and publish' })).toBeVisible()
    const publishedCard = review.locator(`#request-${post.slug}`)
    await expect(publishedCard.getByText('Auto-published · Not screened').first()).toBeVisible()
    await publishedCard.getByText('Discussion, status and request controls', { exact: true }).click()
    await publishedCard.getByText('Auto-published edit history', { exact: true }).click()
    await expect(publishedCard.getByText(title, { exact: true })).toBeVisible()
    await expect(publishedCard.getByText(comment, { exact: true })).toBeVisible()
    await shot(review, 'held-pdf', width)
    checks.push({ width, publicOpenPost: true, immediatePublicComment: true, immediateEditsWithPrivateHistory: true, originalImagePublic: true, pdfPrivateWithReviewReason: true })
    await Promise.all([operator.context.close(), requester.context.close(), guest.close()])
  }
  harness.assertNoRateLimits()
  await manifest('feedback-moderation', pageErrors, checks, origin)
} finally {
  await browser.close()
  await runtime?.close()
}
