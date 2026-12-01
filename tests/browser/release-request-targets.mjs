import assert from 'node:assert/strict'
import { expect } from '@playwright/test'
import { moderationJourney } from './moderation-runtime.mjs'

await moderationJourney('release-request-targets',async({origin,operator,json,send,person,pageFor,capture})=>{
 const author=await person('request-author@example.test','Private author')
 const follower=await person('request-follower@example.test','Private follower')
 const requesterHeaders={Authorization:`Bearer ${author.token}`}
 const followerHeaders={Authorization:`Bearer ${follower.token}`}
 const title='Download a workspace export'
 const request=await json('/api/public/requests',{title,description:'Private customer words',boardSlug:'finance',idempotencyKey:crypto.randomUUID()},requesterHeaders,'POST',201)
 await json(`/api/operator/moderation/${request.slug}`,{verdict:'approved',title,description:'Download a copy of workspace records.',boardSlug:'finance',displayName:'Customer'},operator)
 await send(`/api/public/requests/${request.slug}/follow`,{},followerHeaders,'POST',204)
 await json('/api/operator/catalog/tags',{name:'Exports'},operator,'POST',201)
 const page=await pageFor({cookie:operator.Cookie})
 await page.goto(`${origin}/app/releases`,{waitUntil:'networkidle'})
 const editor=page.locator('form').filter({has:page.getByRole('heading',{name:'Create release draft',exact:true})})
 const save=async(path,method)=>{
  const [response]=await Promise.all([
   page.waitForResponse(result=>new URL(result.url()).pathname===path&&result.request().method()===method),
   page.getByRole('button',{name:'Save draft',exact:true}).click(),
  ])
  assert.equal(response.status(),method==='POST'?201:200,await response.text())
  return response.json()
 }
 await editor.getByLabel('Title',{exact:true}).fill('Workspace exports are available')
 await editor.getByLabel('Body',{exact:true}).fill('Download a workspace export from Settings.')
 await editor.getByLabel('Exports',{exact:true}).check()
 await editor.getByLabel('Find a published request').fill('workspace export')
 await editor.getByLabel(`${title} — Open`,{exact:true}).check()
 await capture(page,'REL-019-request-draft')
 const release=await save('/api/operator/releases','POST')
 await page.goto(`${origin}/app/releases/${release.slug}`,{waitUntil:'networkidle'})
 const edit=page.locator('form').filter({has:page.getByRole('heading',{name:'Edit release draft',exact:true})})
 await expect(edit.getByLabel(`${title} — Open`,{exact:true})).toBeChecked()
 const publish=async(status)=>{
  const [response]=await Promise.all([
   page.waitForResponse(result=>new URL(result.url()).pathname===`/api/operator/releases/${release.slug}/publish`&&result.request().method()==='POST'),
   page.getByRole('button',{name:'Publish release',exact:true}).click(),
  ])
  assert.equal(response.status(),status,await response.text())
 }
 await publish(422)
 await expect(page.getByRole('status').filter({hasText:'must be Shipped'})).toBeVisible()
 await edit.getByLabel('Mark linked requests Shipped',{exact:true}).check()
 await save(`/api/operator/releases/${release.slug}`,'PATCH')
 await page.reload({waitUntil:'networkidle'})
 await expect(edit.getByLabel('Mark linked requests Shipped',{exact:true})).toBeChecked()
 await publish(200)
 const targets=page.getByRole('region',{name:'Release targets',exact:true})
 await expect(targets.getByText('Shipped',{exact:true})).toBeVisible()
 await expect(page.getByText('Recipient snapshot',{exact:true}).locator('xpath=following-sibling::dd')).toHaveText('1')
 await capture(page,'REL-019-request-shipped')
 const portal=await pageFor({token:follower.token})
 await portal.goto(`${origin}/portal/updates/${release.slug}`,{waitUntil:'networkidle'})
 const linked=portal.getByRole('region',{name:'Linked requests',exact:true}).getByRole('link',{name:title,exact:true})
 await expect(linked).toHaveAttribute('href',`/portal/feedback/${request.slug}`)
 await expect(portal.getByRole('combobox',{name:title,exact:true})).toBeVisible()
 await expect(portal.getByRole('main')).not.toContainText('Private customer words')
 await expect(portal.getByRole('main')).not.toContainText('Private follower')
 await portal.getByRole('combobox',{name:title,exact:true}).selectOption('adopted')
 await portal.getByRole('button',{name:'Save outcomes',exact:true}).click()
 await expect(portal.getByText('Your outcomes are saved.',{exact:true})).toBeVisible()
 await capture(portal,'REL-019-requester-outcome')
},[1440,390])
