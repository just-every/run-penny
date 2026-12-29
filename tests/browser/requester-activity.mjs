import assert from 'node:assert/strict'
import {moderationJourney} from './moderation-runtime.mjs'

await moderationJourney('requester-activity',async({origin,operator,json,send,person,pageFor,capture})=>{
 const identity=await person('eli@example.test','Eli Wong'),auth={Authorization:`Bearer ${identity.token}`}
 const make=title=>json('/api/public/requests',{title,description:'Our finance team needs this workflow.',boardSlug:'finance',idempotencyKey:crypto.randomUUID()},auth,'POST',201)
 const request=await make('Schedule monthly finance exports')
 await json(`/api/operator/moderation/${request.slug}`,{verdict:'approved',title:'Schedule monthly finance exports',description:'Schedule finance exports each month.',boardSlug:'finance',displayName:'Eli Wong'},operator)
 await make('Email the weekly finance summary')
 const rejected=await make('Download invoices as a spreadsheet')
 await json(`/api/operator/moderation/${rejected.slug}`,{verdict:'rejected',reason:'Use the existing invoice export.',notifyAuthor:false},operator)
 await send(`/api/public/requests/${request.slug}/follow`,{},auth,'POST',204)
 for(const [body,verdict] of [['Please keep the reporting timezone.','approved'],['Include our finance team in the preview.','awaiting_review'],['This is already available.','rejected']]){
  const comment=await json(`/api/public/requests/${request.slug}/comments`,{body},auth,'POST',201)
  if(verdict!=='awaiting_review')await json(`/api/operator/comments/${comment.id}/moderate`,{verdict,...(verdict==='approved'?{publicAuthorDisplayName:'Eli Wong'}:{reason:'Please describe the problem you need solved.',notifyAuthor:false})},operator)
 }
 const customer=await pageFor({token:identity.token})
 await customer.goto(origin+'/portal/feedback/activity',{waitUntil:'networkidle'})
 const updates=customer.locator('section').filter({has:customer.getByRole('heading',{name:'Email product updates',exact:true})}).last()
 const subscribe=updates.getByRole('button',{name:'Subscribe to product updates',exact:true})
 await subscribe.waitFor()
 const activity=await json('/api/public/requester/activity',undefined,auth)
 assert.equal(activity.requests.length,3);assert.equal(activity.votes.length,3);assert.equal(activity.follows.length,1);assert.equal(activity.comments.length,3)
 await capture(customer,'activity-unsubscribed')
 await subscribe.click()
 await updates.getByRole('button',{name:'Unsubscribe from product updates',exact:true}).waitFor()
 assert.equal((await json('/api/public/updates/subscription',undefined,auth)).subscribed,true)
 await customer.reload({waitUntil:'networkidle'})
 await updates.getByRole('button',{name:'Unsubscribe from product updates',exact:true}).waitFor()
 await capture(customer,'activity-subscribed')
 await updates.getByRole('button',{name:'Unsubscribe from product updates',exact:true}).click()
 await subscribe.waitFor()
 assert.equal((await json('/api/public/updates/subscription',undefined,auth)).subscribed,false)
 assert.deepEqual(await json('/api/public/requester/activity',undefined,auth),activity)
 await customer.getByRole('button',{name:'Mute updates',exact:true}).click()
 await customer.getByRole('button',{name:'Unmute updates',exact:true}).waitFor()
 await customer.getByRole('button',{name:'Unfollow',exact:true}).click()
 assert.equal((await json('/api/public/requester/activity',undefined,auth)).follows.length,0)
 await capture(customer,'activity-unfollowed')
 assert.deepEqual(await customer.context().cookies(),[])
 // A transport failure stays visible and retry returns to the real endpoint.
 await customer.route('**/api/public/updates/subscription',route=>route.fulfill({status:503,contentType:'application/json',body:'{}'}))
 await customer.reload({waitUntil:'networkidle'})
 await updates.getByRole('button',{name:'Try again',exact:true}).waitFor()
 await capture(customer,'subscription-unavailable')
 await customer.unroute('**/api/public/updates/subscription')
 await updates.getByRole('button',{name:'Try again',exact:true}).click()
 await subscribe.waitFor()
 await customer.route('**/api/public/updates/subscription',route=>route.fulfill({status:401,contentType:'application/json',body:'{}'}))
 await subscribe.click()
 await updates.getByRole('alert').waitFor()
 await capture(customer,'subscription-session-expired')
})

// REQ-008, REQ-009, REQ-025. Each author can return from their own submission to the published outcome.
await moderationJourney('merged-request-activity',async({origin,operator,json,send,person,pageFor,capture,runtime})=>{
 const priya=await person('priya@example.test','Priya'),marco=await person('marco@example.test','Marco')
 const outbox=runtime.outbox.length
 const auth=who=>({Authorization:`Bearer ${who.token}`})
 const activity=who=>json('/api/public/requester/activity',undefined,auth(who))
 const read=path=>json('/api/operator/'+path,undefined,operator)
 const post=(path,body,status=200)=>json('/api/operator/'+path,body,operator,'POST',status)
 async function publish(who,title,description,publicTitle=title){
  const {slug}=await json('/api/public/requests',{title,description,boardSlug:'finance',idempotencyKey:crypto.randomUUID()},auth(who),'POST',201)
  await post('moderation/'+slug,{verdict:'approved',title:publicTitle,description,boardSlug:'finance',displayName:who.displayName})
  return slug
 }
 const title='Export invoices to CSV',original='Invoice export for Violet Ledger',duplicate='Download invoices as a CSV'
 const main=await publish(priya,original,'Download selected invoices for reconciliation.',title)
 const copy=await publish(marco,duplicate,'Get a spreadsheet of existing invoices.')
 const other=await publish(marco,'Import invoices from CSV','Upload a file to create new invoices.')
 // Marco also voted on the original. His two votes should count once together.
 await send(`/api/public/requests/${main}/vote`,{},auth(marco),'POST',204)
 await post(`requests/${copy}/merge`,{targetSlug:main,notifySubscribers:false})
 const context=await read(`requests/${main}/context`)
 assert.equal(context.mergeHistory[0].sourceSlug,copy)
 assert.equal(context.demand.voteCount,2)
 const oldLink=await send('/portal/feedback/'+copy,undefined,{},'GET',301)
 assert.equal(oldLink.headers.get('location'),'/portal/feedback/'+main)

 const ownerOperatorId=(await read('ownership/catalog')).operators[0].id
 const decision=await post('decisions',{question:'How should we support reconciliation?',ownerOperatorId},201)
 const path='decisions/'+decision.id
 const bet=await post(path+'/bets',{title,summary:'Export the selected invoices.'},201)
 await post(path+'/bets',{title:'Accounting API',summary:'Connect directly to a ledger.'},201)
 const source=await read(`requests/${copy}/context`)
 for(const {id} of [...context.mergeEvidence,...source.mergeEvidence]){
  await json(`/api/operator/evidence/${id}/links`,{target:'bet',targetId:bet.id,stance:'supporting'},operator,'PUT')
 }
 const rationale='Both reports describe manual reconciliation.'
 await post(path+'/commit',{ownerOperatorId,selectedCandidateBetId:bet.id,rationale,confidence:'high',reviewAt:new Date(Date.now()+30*86400000).toISOString().slice(0,10)})
 const [revision]=(await read(path+'/history')).revisions
 assert.equal(revision.selectedCandidateBetId,bet.id)
 assert.equal(revision.evidence.length,2)

 const body='Choose Export CSV on the Invoices page to download the selected invoices.'
 await post(`requests/${main}/status-updates`,{status:'shipped',body})
 const board=await json('/api/public/requests?board=finance')
 assert.deepEqual(board.map(r=>[r.slug,r.status]).sort(),[[main,'shipped'],[other,'open']].sort())
 const detail=await json('/api/public/requests/'+main)
 assert.deepEqual(detail.statusUpdates.map(u=>[u.status,u.body]),[['shipped',body]])
 assert.deepEqual((await json('/api/public/requests/'+other)).statusUpdates,[])
 const notified=await read('loop-health?metric=notified&page=1')
 assert.deepEqual(notified.items.map(item=>item.id),[context.requestId])
 const {loopHealth}=await read('overview')
 assert.equal(loopHealth.ownership.total,2)
 assert.equal(loopHealth.notified.total,1)
 assert.equal(loopHealth.notified.notified,0)

 for(const [who,slug,wording,width] of [[priya,main,original,1440],[marco,copy,duplicate,390]]){
  const data=await activity(who)
  const own=data.requests.find(r=>r.slug===slug)
  assert.equal(own.moderationState,'approved')
  assert.equal(own.publicState,detail.status)
  assert.equal(own.publicSlug,main)
  assert.equal(own.title,wording)
  assert.ok(!JSON.stringify(data).includes(rationale))
  if(who===marco){
   assert.ok(!JSON.stringify(data).includes(original))
   assert.equal(data.requests.find(r=>r.slug===other).publicState,'open')
  }
  const page=await pageFor(who)
  await page.setViewportSize({width,height:900})
  await page.goto(origin+'/portal/feedback/activity')
  const card=page.locator('section').filter({has:page.getByRole('heading',{name:wording,exact:true})}).last()
  const text=await card.innerText()
  assert.ok(text.toLowerCase().includes(detail.status))
  if(who===marco)assert.ok(text.includes(detail.title))
  await capture(page,'shipped-request',card)
  await card.getByRole('link').click()
  await page.getByText(body,{exact:true}).waitFor()
  assert.equal(new URL(page.url()).pathname,'/portal/feedback/'+main)
 }

 // The same browser must see a reversal through both the saved page and its public read.
 const visitor=await pageFor()
 async function visitDuplicate(){
  await visitor.goto(origin+'/portal/feedback/'+copy)
  const status=await visitor.evaluate(async slug=>{
   const response=await fetch('/api/public/requests/'+slug)
   return (await response.json()).status
  },copy)
  return [new URL(visitor.url()).pathname,status]
 }
 assert.deepEqual(await visitDuplicate(),['/portal/feedback/'+main,'shipped'])
 await post('boards',{slug:'private',name:'Internal',visibility:'internal'},201)
 await json(`/api/operator/requests/${main}/board`,{boardSlug:'private'},operator,'PATCH')
 const hidden=(await activity(marco)).requests.find(r=>r.slug===copy)
 for(const value of [main,title,detail.status])assert.ok(!JSON.stringify(hidden).includes(value))
 await post(`requests/${copy}/unmerge`,{mergeId:context.mergeHistory[0].id})
 const restored=(await activity(marco)).requests.find(r=>r.slug===copy)
 assert.equal(restored.publicState,'open')
 assert.equal(restored.publicSlug,copy)
 assert.deepEqual(await visitDuplicate(),['/portal/feedback/'+copy,'open'])
 assert.equal(runtime.outbox.length,outbox)
})
