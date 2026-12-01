import assert from 'node:assert/strict'
import { expect } from '@playwright/test'
import { moderationJourney } from './moderation-runtime.mjs'

await moderationJourney('published-feedback', async ({runtime,origin,operator,json,send,person,pageFor,capture})=>{
  const owner = await pageFor({cookie:operator.Cookie})
  const visitor = await pageFor()
  const identity = await person('correction-author@example.test','Reporting customer')
  const requester = {Authorization:`Bearer ${identity.token}`}
  const customer = await pageFor({token:identity.token})
  const category = await json('/api/operator/boards/finance/categories',{name:'Automated finance'},operator,'POST',201)

  for (const width of [1440,390]) {
    for (const page of [owner,visitor,customer]) await page.setViewportSize({width,height:width===390?844:900})
    const title = `Papertrail ${width} exports`, description = 'This was the public description before correction.'
    const corrected = `Rainier ${width} exports`
    const request = await json('/api/public/requests',{title,description,boardSlug:'finance',idempotencyKey:crypto.randomUUID()},requester,'POST',201)
    const base = `/api/operator/requests/${request.slug}`, publicApi = `/api/public/requests/${request.slug}`
    await json(`/api/operator/moderation/${request.slug}`,{verdict:'approved',title,description,boardSlug:'finance',displayName:'Reporting customer'},operator)
    const comment = await json(`${base}/comments`,{body:'The old operator clarification.'},operator,'POST',201)
    await json(`${base}/status-updates`,{status:'planned',body:'The old status wording.',publicEta:'2027-Q3',pinned:true},operator)
    const original = await json(publicApi)
    const upload = new FormData()
    upload.set('file',new File(['Private report attachment bytes'],'report.pdf',{type:'application/pdf'}))
    const uploaded = await fetch(origin+`${publicApi}/attachments`,{method:'POST',headers:{Origin:origin,...requester},body:upload})
    assert.equal(uploaded.status,201,await uploaded.clone().text())
    const file = await uploaded.json()
    await json(`/api/operator/attachments/${file.id}/moderate`,{verdict:'approved'},operator)
    const mailCount = runtime.outbox.length

    const {requestId} = await json(`${base}/context`,undefined,operator)
    await owner.goto(origin+`/app/moderation?item=${requestId}`)
    const card = owner.locator(`#request-${request.slug}`)
    await card.getByText('Discussion, status and request controls',{exact:true}).click()
    const published = card.getByRole('region',{name:'Published feedback',exact:true})
    const requestForm = published.locator('details').filter({has:owner.getByText('Edit published request',{exact:true})})
    await requestForm.locator('summary').click()
    await expect(requestForm.getByLabel('Published title')).toHaveValue(title)
    await expect(requestForm.getByLabel('Published description')).toHaveValue(description)
    await requestForm.getByLabel('Published title').fill(corrected)
    await requestForm.getByLabel('Published description').fill('This workbook is delivered each month.')
    await requestForm.getByLabel('Published category').selectOption(category.id)
    await requestForm.getByRole('combobox',{name:/^Reason\b/}).selectOption('factual_correction')

    async function save(button, path, method='PATCH') {
      const result = owner.waitForResponse(response=>new URL(response.url()).pathname===path && response.request().method()===method)
      await button.click()
      const response = await result
      assert.equal(response.status(),200,await response.text())
    }
    await save(requestForm.getByRole('button',{name:'Save request correction'}),base)
    await expect(card.getByRole('heading',{name:corrected,exact:true})).toBeVisible()
    const commentForm = published.locator('details').filter({has:owner.getByText(/^Edit published comment by /)})
    await commentForm.locator('summary').click()
    await commentForm.getByLabel('Comment wording').fill('The corrected operator clarification.')
    await save(commentForm.getByRole('button',{name:'Save wording correction'}),`${base}/comments/${comment.id}`)
    const statusForm = published.locator('details').filter({has:owner.getByText(/^Edit status update · Planned ·/)})
    await statusForm.locator('summary').click()
    await statusForm.getByLabel('Status update wording').fill('The corrected status wording.')
    await save(statusForm.getByRole('button',{name:'Save wording correction'}),`${base}/status-updates/${original.statusUpdates[0].id}`)
    await save(published.getByRole('button',{name:'Withdraw attachment'}),`${base}/attachments/${file.id}/withdraw`,'POST')
    const attachments = published.getByRole('region',{name:'Published and withdrawn attachments'})
    await expect(attachments.getByText('Withdrawn from the portal')).toBeVisible()
    await expect(attachments.getByRole('link',{name:'report.pdf'})).toHaveAttribute('href',`/api/operator/attachments/${file.id}`)
    const history = published.getByText('Published feedback history',{exact:true})
    await history.click()
    const historyList = history.locator('..')
    for (const wording of [title,description,'The old operator clarification.','The old status wording.','report.pdf']) {
      await expect(historyList.getByText(wording,{exact:true})).toBeVisible()
    }
    await expect(historyList.locator('time')).toHaveCount(4)
    await capture(owner,'correction-history',card)

    await visitor.goto(origin+'/portal/feedback')
    const search = visitor.getByLabel('Search feedback',{exact:true})
    await search.fill(corrected)
    await visitor.getByRole('button',{name:'Search',exact:true}).click()
    await expect(visitor.getByRole('heading',{name:corrected,exact:true})).toBeVisible()
    await search.fill(title)
    await visitor.getByRole('button',{name:'Search',exact:true}).click()
    await expect(visitor.getByRole('heading',{name:corrected,exact:true})).toHaveCount(0)
    assert.deepEqual(await json('/api/public/requests?q='+encodeURIComponent(title)),[])
    await visitor.goto(origin+`/portal/feedback/${request.slug}`)
    await expect(visitor.getByRole('heading',{name:corrected,exact:true})).toBeVisible()
    await expect(visitor.getByText(/Edited$/)).toBeVisible()
    await expect(visitor.getByText('The corrected status wording.',{exact:true})).toBeVisible()
    await expect(visitor.getByText('Public ETA: 2027-Q3',{exact:true})).toBeVisible()
    for (const prior of [title,description,'The old operator clarification.','The old status wording.','report.pdf']) {
      await expect(visitor.getByText(prior,{exact:true})).toHaveCount(0)
    }
    assert.deepEqual((await json(publicApi)).statusUpdates,[{...original.statusUpdates[0],body:'The corrected status wording.'}])
    assert.equal((await json(publicApi)).status,original.status)
    await send(`/api/public/attachments/${file.id}`,undefined,{},'GET',404)
    await capture(visitor,'corrected-portal')

    await customer.goto(origin+'/portal/feedback/activity')
    const ownRequest = customer.getByRole('heading',{name:corrected,exact:true}).locator('..')
    await ownRequest.getByText('Edit request',{exact:true}).click()
    await expect(ownRequest.getByRole('textbox',{name:'Title',exact:true})).toHaveValue(corrected)
    assert.equal(runtime.outbox.length,mailCount)
  }
})
