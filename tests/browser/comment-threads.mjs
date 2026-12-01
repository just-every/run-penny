import assert from 'node:assert/strict'
import { fileURLToPath } from 'node:url'
import { expect } from '@playwright/test'
import { openRequestControls, shot } from './requester-evidence.mjs'

const imageName='export-preview.gif'
const image=fileURLToPath(new URL(`../fixtures/${imageName}`,import.meta.url))

export async function proveCommentThreads({harness,page,review,card,slug,width,token,clientAddress}) {
  const {origin,api}=harness,path=`/api/public/requests/${slug}`
  const operatorPath=`/api/operator/requests/${slug}/comments`
  const detail=async()=>(await api(path)).json()
  const parentText='What would your ideal export look like?'
  const requesterReply='The attached preview shows the monthly columns.'
  const operatorReply='We can preserve those column headings.'
  const {id:parentId}=await (await api(operatorPath,{body:parentText},review.request)).json()
  await page.reload()
  const discussion=page.getByRole('region',{name:'Published comments',exact:true})
  const thread=discussion.getByRole('article',{name:parentText,exact:true})
  await thread.getByText('Reply',{exact:true}).click()
  await thread.getByLabel('Write a reply',{exact:true}).fill(requesterReply)
  await thread.getByLabel('Image (optional)',{exact:true}).setInputFiles(image)
  const sent=page.waitForResponse(response=>response.url()===origin+path+'/comments'&&response.request().method()==='POST')
  await thread.getByRole('button',{name:'Send reply for review',exact:true}).click()
  const submitted=await sent
  assert.equal(submitted.status(),201,await submitted.text())
  const {id:replyId}=await submitted.json()
  await expect(thread.getByRole('status')).toHaveText('Your reply is awaiting review.')
  await expect(discussion.getByText(requesterReply,{exact:true})).toHaveCount(0)
  await review.reload()
  await openRequestControls(card)
  const held=card.locator('form').filter({has:review.getByRole('heading',{name:'Reply',exact:true})})
  await expect(held.getByText(parentText,{exact:true})).toBeVisible()
  const imageLink=held.getByRole('link',{name:imageName})
  const attachmentPath='/api/public/attachments/'+(await imageLink.getAttribute('href')).split('/').at(-1)
  assert.equal((await fetch(origin+attachmentPath)).status,404)
  await held.getByRole('button',{name:'Approve reply',exact:true}).click()
  await expect(held).toHaveCount(0)
  await page.reload()
  const replies=thread.getByRole('list',{name:'Replies',exact:true})
  await expect(replies.getByText(requesterReply,{exact:true})).toBeVisible()
  const rendered=replies.getByRole('img',{name:imageName,exact:true})
  await expect(rendered).toBeVisible()
  await expect.poll(()=>rendered.evaluate(img=>img.naturalWidth)).toBeGreaterThan(0)
  await expect(discussion.getByRole('article',{name:'Monthly scheduling would remove a repeated manual step.',exact:true}).getByRole('list')).toHaveCount(0)

  const parentControl=card.locator('article').filter({has:review.getByText(parentText,{exact:true})})
  await parentControl.getByText('Reply publicly',{exact:true}).click()
  await parentControl.getByLabel('Write a reply',{exact:true}).fill(operatorReply)
  await parentControl.getByRole('button',{name:'Post public reply',exact:true}).click()
  await expect(parentControl.getByRole('status').filter({hasText:'Your reply is public.'})).toBeVisible()
  await page.reload()
  await expect(replies.getByRole('listitem')).toHaveCount(2)
  await expect(replies.getByRole('listitem').first()).toContainText(requesterReply)
  await expect(replies.getByRole('listitem').last()).toContainText(operatorReply)
  await shot(page,'threaded-comments',width)

  await api(`/api/operator/comments/${parentId}/moderate`,{verdict:'rejected',reason:'Remove this discussion from the board.'},review.request)
  await page.reload()
  await expect(thread).toHaveCount(0)
  await expect(discussion.getByText('Monthly scheduling would remove a repeated manual step.',{exact:true})).toBeVisible()
  assert.equal((await detail()).commentCount,1)
  assert.equal((await fetch(origin+attachmentPath)).status,404)
  const refused=await fetch(origin+path+'/comments',{method:'POST',headers:{Origin:origin,'Content-Type':'application/json',
    Authorization:`Bearer ${token}`,'CF-Connecting-IP':clientAddress},body:JSON.stringify({parentId,body:'A stale reply.'})})
  assert.equal(refused.status,404)
  assert.deepEqual(await refused.json(),{error:'comment_parent_unavailable'})
  assert.ok(!(await detail()).comments.some(comment=>comment.id===replyId))
  console.log(`REQ-037: thread review, image, public operator reply and hidden parent passed at ${width}px`)
}
