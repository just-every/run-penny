import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { createServer } from 'node:http'
import { readFile } from 'node:fs/promises'
import { chromium, expect } from '@playwright/test'
import { signRequester } from '../../examples/host-identity/sign.mjs'
import { startBrowserRuntime } from './base-runtime.mjs'
import { browserOptions } from './browser-options.mjs'
import { explicitConsentBoard } from './explicit-consent-board.mjs'

const axe = await readFile(new URL('../../node_modules/axe-core/axe.min.js',import.meta.url),'utf8')
const widgetFile = name => readFile(new URL('../../integrations/widget/'+name,import.meta.url))
const companyName = 'Fixture Product Company'
const accent = '#164e63'
const longTitle = 'ProductReference'.repeat(10)
const privateAnswer = 'Finance operations in the host product'
const metadata = {area:'private-widget-metadata',filters:{group:['billing',42]}}

async function startHost(pennyOrigin,identity,stylesheetUrl) {
  const moduleUrl = stylesheetUrl ? '/bundled/widget.js' : '/assets/penny/widget.js'
  const assets = {
    '/': ['text/html', '<!doctype html><html lang="en"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Fixture product</title><main><h1>Product workspace</h1></main><script type="module" src="/feedback.js"></script></html>'],
    '/feedback.js': ['text/javascript', `import { mountPennyWidget } from ${JSON.stringify(moduleUrl)}
      mountPennyWidget({
        origin: ${JSON.stringify(pennyOrigin)},
        label: 'Product feedback',
        metadata: ${JSON.stringify(metadata)},
        stylesheetUrl: ${JSON.stringify(stylesheetUrl)},
        identify: async (signal) => {
          const result = await fetch('/feedback/identity', {signal, cache:'no-store'})
          if (!result.ok) throw new Error('Sign-in is unavailable')
          return result.json()
        },
      })`],
    [moduleUrl]: ['text/javascript', await widgetFile('widget.js')],
    '/assets/penny/widget.css': ['text/css', await widgetFile('widget.css')],
    '/feedback/identity': ['application/json', JSON.stringify(identity)],
  }
  const server = createServer((req,res)=>{
    const path = new URL(req.url,'http://localhost').pathname
    const asset = assets[path.startsWith('/workspace/')?'/':path]
    if (!asset) { res.writeHead(path==='/favicon.ico'?204:404).end(); return }
    res.writeHead(200,{
      'Content-Type':asset[0],
      'Content-Security-Policy':`default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; frame-src ${pennyOrigin}`,
      'Cache-Control':'no-store',
    }).end(asset[1])
  })
  await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(0,'127.0.0.1',resolve)})
  return {
    origin:`http://localhost:${server.address().port}`,
    close:()=>new Promise(resolve=>{server.close(resolve);server.closeAllConnections()}),
  }
}

async function audit(target) {
  assert.equal(await target.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false,'no horizontal overflow')
  await target.evaluate(axe)
  assert.deepEqual(await target.evaluate(async()=>(await window.axe.run()).violations.filter(row=>['serious','critical'].includes(row.impact)).map(row=>row.id)),[])
}

async function journey(browser,runtime,width,{hostSecret,setupToken}) {
  const {origin} = runtime
  const who = {email:`widget-${width}@example.test`,displayName:'Widget customer'}
  const identity = signRequester(who,{secret:hostSecret,appOrigin:origin})
  const signed = {'X-Penny-Identity':identity.claims,'X-Penny-Identity-Signature':identity.signature}
  const host = await startHost(origin,identity,width===390?'/assets/penny/widget.css':undefined)
  const pageUrl = host.origin+`/workspace/private-host-page?item=${width}#billing`
  let context
  try {
    async function api(path,{body,method=body===undefined?'GET':'POST',headers={},status=200}={}) {
      const form = body instanceof URLSearchParams
      const upload = body instanceof FormData
      const response = await fetch(origin+path,{method,redirect:'manual',headers:{
        Origin:origin,...(body===undefined||upload?{}:{'Content-Type':form?'application/x-www-form-urlencoded':'application/json'}),...headers,
      },body:body===undefined?undefined:form||upload?body:JSON.stringify(body)})
      assert.equal(response.status,status,`${method} ${path}: ${await response.clone().text()}`)
      return response
    }
    const bootstrap = await api('/auth/bootstrap',{body:{token:setupToken,displayName:'Owner',returnTo:'/app'},status:303})
    const operator = {Cookie:bootstrap.headers.get('set-cookie').split(';')[0]}
    await api('/setup',{headers:operator,status:303,body:new URLSearchParams({
      confirm:'yes',companyName,postalAddress:'1 Fixture Street',timezone:'UTC',quietStart:'20',quietEnd:'8',
    })})
    await api('/api/operator/settings/frames',{headers:operator,method:'PUT',body:{publicOriginAllowlist:[host.origin]}})
    const appearance = new FormData()
    appearance.set('settings', JSON.stringify({description:'Fixture product feedback',accent,showLogo:true,theme:'dark'}))
    const logo = await readFile(new URL('../../public/brand/portal-icon.png',import.meta.url))
    appearance.set('logo',new File([logo],'company.png',{type:'image/png'}))
    await api('/api/operator/settings/branding',{headers:operator,method:'PUT',body:appearance})
    const {logoUrl} = await (await api('/api/public/branding')).json()
    await api('/api/operator/boards',{headers:operator,body:{name:'Product feedback',slug:'feedback',visibility:'public',moderationMode:'hold'},status:201})
    await explicitConsentBoard(origin,'feedback',operator.Cookie)
    await api('/api/operator/boards',{headers:operator,body:{name:'Ideas',slug:'ideas',visibility:'public'},status:201})
    const area = {id:'01KAA000000000000000000001',type:'single',label:'Work area',choices:['Finance','Other'],when:null,required:true}
    const question = {id:'01KAA000000000000000000002',type:'text',label:'Which team uses this?',choices:[],when:{questionId:area.id,equals:'Finance'},required:true}
    await api('/api/operator/boards/ideas/submission-form',{headers:operator,method:'PUT',body:{revision:null,questions:[area,question]}})
    const submission = title => ({boardSlug:'feedback',title,description:'Feedback from the product workspace.',idempotencyKey:crypto.randomUUID()})
    async function approve(slug,title) {
      await api('/api/operator/moderation/'+slug,{headers:operator,body:{verdict:'approved',title,description:'Approved customer wording.',boardSlug:'feedback',displayName:'Reviewed customer'}})
    }
    const seed = signRequester({email:'seed-customer@example.test',displayName:'Seed customer'},{secret:hostSecret,appOrigin:origin})
    const seedHeaders = {'X-Penny-Identity':seed.claims,'X-Penny-Identity-Signature':seed.signature}
    for (const title of ['Scheduled exports','Keyboard shortcuts',longTitle]) {
      const {slug} = await (await api('/api/public/requests',{headers:seedHeaders,body:submission(title),status:201})).json()
      await approve(slug,title)
      if(title==='Scheduled exports') await api('/api/operator/requests/'+slug+'/polls',{
        headers:operator,body:{prompt:'How important are exports?',choices:['Essential','Optional']},status:201,
      })
    }

    context = await browser.newContext({viewport:{width,height:width===390?844:900}})
    const page = await context.newPage()
    const requests=[],cookieResponses=[],errors=[]
    page.on('request',request=>requests.push(request))
    page.on('response',response=>cookieResponses.push(response.headerValue('set-cookie')))
    page.on('pageerror',error=>errors.push(error.message))
    const logBrowserError = message => { if (message.type()==='error') errors.push(message.text()) }
    page.on('console',logBrowserError)
    await page.goto(pageUrl)
    const launcher = page.getByRole('button',{name:'Product feedback',exact:true})
    await expect(launcher).toBeVisible()
    assert.equal(requests.some(request=>new URL(request.url()).origin===origin || request.url().endsWith('/feedback/identity')),false)
    const nextPageUrl=host.origin+'/workspace/next-page'
    await page.route(origin+'/portal/widget',async route=>{
      // Host apps can navigate while the panel is loading. Keep the page
      // where the customer opened feedback as the evidence context.
      await page.evaluate(url=>history.replaceState(null,'',url),nextPageUrl)
      await route.continue()
    },{times:1})
    const widgetDocument = page.waitForResponse(origin+'/portal/widget')
    await launcher.focus()
    await page.keyboard.press('Enter')
    assert.ok((await (await widgetDocument).headerValue('content-security-policy')).includes(`frame-ancestors 'self' ${host.origin}`))
    const widget = page.frameLocator('iframe[title="Product feedback panel"]')
    await expect(widget.getByText('Signed in as Widget customer')).toBeVisible()
    const frame = page.frames().find(frame=>frame.url()===origin+'/portal/widget')
    assert.ok(frame)
    await expect(widget.getByRole('heading',{name:companyName+' feedback'})).toBeVisible()
    await expect(widget.locator('.public-portal')).toHaveCSS('color-scheme','dark')
    const image = widget.locator('header img')
    await expect(image).toHaveAttribute('src',logoUrl)
    await expect.poll(()=>image.evaluate(node=>node.complete && node.naturalWidth>0)).toBe(true)
    assert.equal(await widget.locator('.public-portal').evaluate(element=>getComputedStyle(element).getPropertyValue('--penny-brand-accent').trim()),accent)
    await expect(widget.getByRole('button',{name:'Keyboard shortcuts'})).toBeVisible()
    const longResult=widget.getByRole('button',{name:longTitle,exact:true})
    await expect(longResult).toBeVisible()
    assert.ok(await longResult.evaluate(element=>{
      const {left,right}=element.getBoundingClientRect()
      return left>=0&&right<=innerWidth
    }),'a long result title fits inside the panel')
    await widget.getByRole('searchbox',{name:'Search feedback'}).fill('scheduled exports')
    await widget.getByRole('button',{name:'Search',exact:true}).click()
    await expect(widget.getByRole('button',{name:'Keyboard shortcuts'})).toHaveCount(0)
    await widget.getByRole('button',{name:'Scheduled exports',exact:true}).click()
    await expect(widget.getByRole('heading',{name:'Scheduled exports',exact:true})).toBeVisible()
    const poll = widget.getByRole('region',{name:'Feedback poll'})
    await poll.getByRole('combobox').selectOption({label:'Essential'})
    await poll.getByRole('button',{name:'Send poll response'}).click()
    await expect(poll.getByRole('status')).toHaveText('Your response was saved.')
    await widget.getByRole('button',{name:'Vote',exact:true}).click()
    await expect(widget.getByText('Vote saved.',{exact:true})).toBeVisible()
    await widget.getByRole('button',{name:'Follow',exact:true}).click()
    await expect(widget.getByText('Following with email permission.',{exact:true})).toBeVisible()
    await widget.getByLabel('Add a comment').fill('Please include the current month.')
    const comment = page.waitForResponse(response=>response.url().endsWith('/comments') && response.request().method()==='POST')
    await widget.getByRole('button',{name:'Send comment for review'}).click()
    assert.equal((await comment).status(),201)
    await expect(widget.getByText('Your comment is awaiting review.')).toBeVisible()
    await expect(widget.getByText('Please include the current month.')).toHaveCount(0)
    await audit(frame)
    const activity = await (await api('/api/public/requester/activity',{headers:signed})).json()
    assert.equal(activity.votes.length,1)
    const pollResults = await (await api('/api/operator/requests/'+activity.votes[0].slug+'/polls',{headers:operator})).json()
    assert.deepEqual(pollResults.polls[0].totals,[1,0])
    const publicPoll = await (await api('/api/public/requests/'+activity.votes[0].slug+'/poll')).json()
    assert.equal(Object.hasOwn(publicPoll.poll,'totals'),false)
    assert.equal(activity.follows[0].slug,activity.votes[0].slug)
    await widget.getByRole('button',{name:'All feedback'}).click()
    await widget.getByRole('button',{name:'Submit feedback'}).click()
    await expect(widget.getByLabel('Title',{exact:true})).toBeVisible()
    await audit(frame)
    await widget.getByRole('combobox',{name:/^Board/}).selectOption('feedback')
    await widget.getByLabel('Title',{exact:true}).fill('Download invoices in bulk')
    await widget.getByLabel('Problem description').fill('Monthly invoice records need a single download.')
    const submitted = page.waitForResponse(response=>response.url()===origin+'/api/public/requests' && response.request().method()==='POST')
    await widget.getByRole('button',{name:'Send for review'}).click()
    const response = await submitted
    assert.equal(response.status(),201,await response.text())
    const {slug} = await response.json()
    await expect(widget.getByRole('heading',{name:'Feedback is awaiting review'})).toBeVisible()
    assert.equal((await api('/api/public/requests/'+slug,{status:404})).status,404)
    const privateEvidence = await (await api('/api/operator/evidence',{headers:operator})).text()
    for (const marker of [pageUrl,metadata.area,'billing']) assert.ok(privateEvidence.includes(marker),'operator evidence contains '+marker)
    assert.ok(!privateEvidence.includes(nextPageUrl))
    await api('/api/operator/evidence',{status:401})
    await approve(slug,'Download invoices in bulk')
    for (const path of ['/api/public/requests','/api/public/requests/'+slug,'/portal/feedback/'+slug]) {
      const publicText = await (await api(path)).text()
      assert.ok(publicText.includes('Download invoices in bulk'))
      for (const marker of ['private-host-page',metadata.area,who.email]) assert.ok(!publicText.includes(marker),'private marker excluded from '+path)
    }
    await widget.getByRole('button',{name:'All feedback'}).click()
    await widget.getByRole('searchbox',{name:'Search feedback'}).fill('download invoices in bulk')
    await widget.getByRole('button',{name:'Search',exact:true}).click()
    await expect(widget.getByRole('button',{name:'Download invoices in bulk',exact:true})).toBeVisible()

    await widget.getByRole('button',{name:'Submit feedback',exact:true}).click()
    await widget.getByRole('combobox',{name:/^Board/}).selectOption('ideas')
    await widget.getByLabel('Title',{exact:true}).fill('Quarterly billing charts')
    await widget.getByLabel('Problem description').fill('Show trends in quarterly spend.')
    const answer = widget.getByLabel('Which team uses this? (required)')
    await expect(answer).toHaveCount(0)
    await widget.getByRole('combobox',{name:/^Work area/}).selectOption('Finance')
    await expect(answer).toHaveAttribute('required','')
    await answer.fill(privateAnswer)
    const published = page.waitForResponse(reply=>reply.url()===origin+'/api/public/requests' && reply.request().method()==='POST')
    await widget.getByRole('button',{name:'Submit feedback',exact:true}).click()
    const publication = await published
    assert.equal(publication.status(),201)
    const live = await publication.json()
    assert.equal(live.moderationState,'approved')
    await expect(widget.getByRole('heading',{name:'Feedback is published'})).toBeVisible()
    const report = await (await api('/api/operator/requests/'+live.slug+'/polls',{headers:operator})).json()
    assert.deepEqual(report.submissions[0].answers.map(answer=>answer.value),['Finance',privateAnswer])
    const detail = await (await api('/api/public/requests/'+live.slug)).text()
    for(const marker of [privateAnswer,pageUrl,metadata.area,who.email]) assert.ok(!detail.includes(marker))
    await widget.getByRole('button',{name:'All feedback'}).click()
    await widget.getByRole('searchbox',{name:'Search feedback'}).fill('Quarterly billing charts')
    await widget.getByRole('button',{name:'Search',exact:true}).click()
    await expect(widget.getByRole('button',{name:'Quarterly billing charts',exact:true})).toBeVisible()

    assert.deepEqual(errors,[])
    // axe injects its own stylesheet, which the fixture's CSP blocks. Keep
    // auditing the app's console outside the accessibility tool's injection.
    page.off('console',logBrowserError)
    await audit(page)
    await audit(frame)
    page.on('console',logBrowserError)
    await frame.getByRole('searchbox').focus()
    await page.keyboard.press('Escape')
    await expect(page.locator('iframe')).toHaveCount(0)
    await expect(launcher).toBeFocused()
    assert.equal(page.url(),nextPageUrl)

    for (const request of requests) {
      const url = new URL(request.url())
      assert.ok([origin,host.origin].includes(url.origin),'no third-party request')
      if (url.origin!==origin) continue
      assert.ok(!request.url().includes('private-host-page'))
      assert.ok(!(await request.headerValue('referer'))?.includes('private-host-page'))
      assert.equal(await request.headerValue('cookie'),null)
      if (request!==response.request() && request!==publication.request()) {
        assert.ok(!request.postData()?.includes('private-host-page'))
        assert.ok(!request.postData()?.includes(metadata.area))
      }
    }
    assert.deepEqual((await Promise.all(cookieResponses)).filter(Boolean),[])
    assert.deepEqual(await context.cookies(origin),[])
    assert.deepEqual(errors,[])
    console.log(`feedback widget: ${width}px interactions, CSP, privacy, keyboard close and accessibility passed`)
  } finally {
    await context?.close()
    await host.close()
  }
}

const browser = await chromium.launch(browserOptions())
try {
  for (const width of [1440,390]) {
    const hostSecret = randomBytes(32).toString('hex')
    const setupToken = randomBytes(32).toString('hex')
    const runtime = await startBrowserRuntime({bindings:{PORTAL_IDENTITY_SECRET:hostSecret,SETUP_TOKEN:setupToken}})
    try { await journey(browser,runtime,width,{hostSecret,setupToken}) } finally { await runtime.close() }
  }
} finally {
  await browser.close()
}
