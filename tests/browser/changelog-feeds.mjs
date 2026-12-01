import assert from 'node:assert/strict'
import { moderationJourney } from './moderation-runtime.mjs'

async function readFeed(page, name, origin, description) {
 const link=page.getByRole('link',{name:`${name} feed`,exact:true})
 assert.equal(await link.count(),1,`Updates offers a visible ${name} subscription`)
 const href=await link.getAttribute('href')
 const type=name==='RSS'?'application/rss+xml':'application/atom+xml'
 const discovery=page.locator(`head link[rel="alternate"][type="${type}"]`)
 assert.equal(await discovery.getAttribute('href'),href)
 const url=new URL(href,origin)
 assert.equal(url.origin,origin)
 const response=await page.request.get(url.href,{maxRedirects:0})
 assert.equal(response.status(),200)
 assert.equal(response.headers()['content-type'].split(';')[0],type)
 assert.equal(response.headers()['set-cookie'],undefined)

 const xml=await response.text()
 for(const privateText of ['Private feed reader','feed-reader@example.test','Private release tag','Private delivery rationale','Private feedback for exports']){
  assert.ok(!xml.includes(privateText))
 }
 const feed=await page.evaluate(({xml,name})=>{
  const doc=new DOMParser().parseFromString(xml,'application/xml')
  const atom='http://www.w3.org/2005/Atom'
  if(doc.querySelector('parsererror'))throw new Error(doc.querySelector('parsererror').textContent)
  const rss=name==='RSS'
  const root=rss?doc.documentElement.querySelector('channel'):doc.documentElement
  const text=(node,selector)=>node.querySelector(selector)?.textContent
  const link=(node,rel)=>Array.from(node.getElementsByTagNameNS(atom,'link')).find(link=>link.parentNode===node&&link.getAttribute('rel')===rel)?.getAttribute('href')
  const rssText=(node)=>{
   const template=document.createElement('template')
   template.innerHTML=text(node,'description')
   if(template.content.querySelector('*'))throw new Error('RSS description became HTML')
   return template.content.textContent
  }
  return {
   format:[doc.documentElement.localName,doc.documentElement.namespaceURI,doc.documentElement.getAttribute('version')],
   title:text(root,'title'),
   description:rss?rssText(root):text(root,'subtitle'),
   page:rss?text(root,'link'):link(root,'alternate'),
   self:link(root,'self'),
   id:rss?null:text(root,'id'),
   updated:rss?null:text(root,'updated'),
   author:rss?null:text(root,'author > name'),
   items:Array.from(root.querySelectorAll(rss?'item':'entry'),item=>{
    if(!rss&&item.querySelector('content')?.getAttribute('type')!=='text')throw new Error('Atom release wording must be plain text')
    const body=rss?rssText(item):text(item,'content')
    return {title:text(item,'title'),body,url:rss?text(item,'link'):link(item,'alternate'),
     id:text(item,rss?'guid':'id'),published:text(item,rss?'pubDate':'published'),
     updated:rss?null:text(item,'updated')}
   }),
  }
 },{xml,name})
 assert.deepEqual(feed.format,name==='RSS'?['rss',null,'2.0']:['feed','http://www.w3.org/2005/Atom',null])
 assert.equal(feed.page,origin+'/portal/updates')
 assert.equal(feed.self,response.url())
 assert.ok(feed.title)
 assert.ok(feed.description)
 if(description)assert.equal(feed.description,description)
 if(name==='Atom'){
  assert.equal(feed.id,feed.page)
  assert.ok(Number.isFinite(Date.parse(feed.updated)))
  assert.ok(feed.author)
 }
 for(const item of feed.items){
  assert.equal(item.id,item.url)
  assert.ok(Number.isFinite(Date.parse(item.published)))
  if(name==='Atom')assert.ok(Date.parse(item.updated)>=Date.parse(item.published))
 }
 return feed.items
}

await moderationJourney('changelog-feeds',async({runtime,origin,operator,json,person,pageFor,capture})=>{
 const visitor=await pageFor()
 const updates=origin+'/portal/updates'
 await visitor.goto(updates,{waitUntil:'networkidle'})
 for(const name of ['RSS','Atom'])assert.deepEqual(await readFeed(visitor,name,origin),[])
 const html=await (await visitor.request.get(updates)).text()
 const discovery=await visitor.evaluate(html=>Array.from(
  new DOMParser().parseFromString(html,'text/html').head.querySelectorAll('link[rel="alternate"]'),
  link=>[link.type,link.getAttribute('href')],
 ),html)
 for(const [name,type] of [['RSS','application/rss+xml'],['Atom','application/atom+xml']]){
  const href=await visitor.getByRole('link',{name:`${name} feed`,exact:true}).getAttribute('href')
  assert.ok(discovery.some(([advertisedType,advertisedHref])=>advertisedType===type&&advertisedHref===href))
 }

 const actor=await runtime.db.prepare('SELECT id FROM operators LIMIT 1').first('id')
 const requester=await person('feed-reader@example.test','Private feed reader')
 const request=await json('/api/public/requests',{title:'Faster exports',description:'Exports should finish sooner',boardSlug:'finance',idempotencyKey:crypto.randomUUID()},{Authorization:`Bearer ${requester.token}`},'POST',201)
 await json(`/api/operator/moderation/${request.slug}`,{verdict:'approved',title:'Faster exports',description:'Finish exports sooner',boardSlug:'finance',displayName:'Export reader'},operator)
 const requestId=await runtime.db.prepare('SELECT id FROM requests WHERE slug=?').bind(request.slug).first('id')
 const evidence=await json('/api/operator/evidence',{sourceType:'interview',wording:'Private feedback for exports',observedAt:new Date().toISOString()},operator,'POST',201)
 const decision=await json('/api/operator/decisions',{question:'How can exports finish sooner?',ownerOperatorId:actor},operator,'POST',201)
 const chosen=await json(`/api/operator/decisions/${decision.id}/bets`,{title:'Batch exports',summary:'Group export work'},operator,'POST',201)
 await json(`/api/operator/decisions/${decision.id}/bets`,{title:'Leave exports unchanged',summary:'Retain the current flow'},operator,'POST',201)
 await json(`/api/operator/evidence/${evidence.id}/links`,{target:'bet',targetId:chosen.id,stance:'supporting'},operator,'PUT')
 const reviewAt=new Date(Date.now()+7*86_400_000).toISOString().slice(0,10)
 const item=await json(`/api/operator/decisions/${decision.id}/commit`,{selectedCandidateBetId:chosen.id,rationale:'Private delivery rationale',ownerOperatorId:actor,confidence:'medium',reviewAt},operator)
 await json(`/api/operator/roadmap/${item.itemId}/approve`,{publicTitle:'Batch exports',publicSummary:'Finish more exports sooner',boardSlug:'finance',requestIds:[requestId]},operator)
 await json(`/api/operator/roadmap/${item.itemId}/move`,{status:'shipped',reason:'Batch exports shipped',idempotencyKey:crypto.randomUUID()},operator)
 const tag=await json('/api/operator/catalog/tags',{name:'Private release tag'},operator,'POST',201)
 const description='Exports & reporting <strong>updates</strong>'
 await json('/api/operator/settings/branding',{description,accent:'#923c19',showLogo:false},operator,'PUT')
 const publicationDate=new Date().toISOString().slice(0,10)
 const draftRelease=(title,body)=>json('/api/operator/releases',{title,body,publicationDate,releaseType:'improved',tagIds:[tag.id],targetIds:[item.itemId],authorOperatorId:actor},operator,'POST',201)
 const releasePath=release=>`/api/operator/releases/${release.slug}`
 const publicUrl=release=>`${updates}/${release.slug}`
 const first=await draftRelease('Original export wording','Superseded export instructions.')
 const second=await draftRelease('Other shipped update','Exports now include a timestamp.')
 const draft=await draftRelease('Private draft update','Draft release content.')
 const scheduled=await draftRelease('Future scheduled update','Scheduled release content.')
 const localTime=new Date(Date.now()+2*86_400_000).toISOString().slice(0,16)
 await json(releasePath(scheduled)+'/schedule',{localTime},operator)
 for(const release of [first,second])await json(releasePath(release)+'/publish',{},operator)

 const before=Object.fromEntries(await Promise.all(['RSS','Atom'].map(async name=>[name,await readFeed(visitor,name,origin,description)])))
 const title='Exports & reports <ready> “today”'
 const body='New wording for **daily reports** & exports.\n\n<script>unsafe()</script> with 2 > 1 and “café” 🚀.'
 await json(releasePath(first)+'/corrections',{expectedVersionId:first.versionId,title,body},operator,'POST',201)
 await visitor.reload({waitUntil:'networkidle'})
 for(const name of ['RSS','Atom']){
  const original=before[name].find(item=>item.url===publicUrl(first))
  assert.equal(original.title,'Original export wording')
  const items=await readFeed(visitor,name,origin,description)
  assert.deepEqual(items.map(item=>item.url).sort(),[publicUrl(first),publicUrl(second)].sort())
  const corrected=items.find(item=>item.url===publicUrl(first))
  assert.deepEqual([corrected.id,corrected.published],[original.id,original.published])
  assert.deepEqual([corrected.title,corrected.body],[title,body])
  if(name==='Atom')assert.ok(Date.parse(corrected.updated)>Date.parse(original.updated))
  for(const item of items){
   const page=await visitor.request.get(item.url,{maxRedirects:0})
   assert.equal(page.status(),200)
   const releaseHtml=await page.text()
   assert.ok(releaseHtml.includes(item===corrected?'New wording for':'Exports now include a timestamp.'))
  }
 }
 for(const release of [draft,scheduled])assert.equal((await visitor.request.get(publicUrl(release),{maxRedirects:0})).status(),404)
 assert.equal((await visitor.request.get(updates+'/unknown.xml',{maxRedirects:0})).status(),404)
 await capture(visitor,'feed-discovery')
 await visitor.setViewportSize({width:390,height:844})
 await capture(visitor,'feed-discovery')
})
