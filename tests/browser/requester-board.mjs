import { chromium, expect } from '@playwright/test'
import { readFile } from 'node:fs/promises'
import { browserOptions } from './browser-options.mjs'
import { proveKeyboardJourney } from './keyboard-journey.mjs'
import { shot,manifest,openRequestControls } from './requester-evidence.mjs'
import { requesterAuth } from './requester-auth.mjs'
const branding=JSON.parse(await readFile(new URL('../../src/branding.json',import.meta.url),'utf8'))
const guidance=branding.submissionGuidance?.trim()
const guidanceOn=page=>guidance?page.getByText(guidance,{exact:true}):page.locator('#submission-guidance')
const browser=await chromium.launch(browserOptions())
let runtime
const errors=[]
try{
 const harness=await requesterAuth(browser);runtime=harness.runtime
 const {origin,api,explicitConsentBoard}=harness,unique=Date.now().toString(36),board=`capture-${unique}`
 const setup=await harness.operator(1440)
 await setup.page.goto(origin+'/portal/feedback/new')
 await setup.page.getByRole('heading',{name:'Posting is closed',exact:true}).waitFor()
 await expect(guidanceOn(setup.page)).toHaveCount(0)
 await api('/api/operator/boards',{name:'Product feedback',slug:board,visibility:'public'},setup.page.request)
 await explicitConsentBoard(board,setup.page.request);await setup.context.close()
 for(const width of [1440,390]){
  const {context:requester,page,token}=await harness.requester(width,`capture-${unique}-${width}@example.test`)
  const {context:operator,page:review}=await harness.operator(width)
  for(const p of [page,review])p.on('pageerror',e=>errors.push(e.message))
  await page.goto(origin+'/portal/feedback/new')
  const form=page.locator('form').filter({has:page.getByRole('button',{name:'Send for review',exact:true})})
  if(guidance){
   await expect(guidanceOn(page)).toBeVisible()
   await expect(form).toHaveAccessibleDescription(guidance)
  }else await expect(guidanceOn(page)).toHaveCount(0)
  await page.getByLabel('Title',{exact:true}).fill(`Scheduled exports ${width} ${unique}`)
  await page.getByLabel('Problem description',{exact:true}).fill('We need a scheduled export for the monthly accountant handoff.')
  await page.locator('select[name=board]').selectOption(board)
  await shot(page,'submission-form',width)
  await page.getByRole('button',{name:'Send for review',exact:true}).click()
  await page.getByRole('heading',{name:'Feedback is awaiting review'}).waitFor()
  await expect(guidanceOn(page)).toHaveCount(0)
  await shot(page,'submitted',width)
  const activity=await (await api('/api/public/requester/activity',undefined,{Authorization:`Bearer ${token}`})).json()
  const slug=activity.requests[0].slug
  await review.goto(origin+'/app/moderation')
  const card=review.locator('article').filter({has:review.getByRole('heading',{name:`Scheduled exports ${width} ${unique}`,exact:true})})
  await card.getByLabel('Public title',{exact:true}).fill(`Scheduled exports ${width} ${unique}`)
  await card.locator('textarea[name=description]').fill('Schedule a monthly export for your accountant.')
  await card.locator('select[name=boardSlug]').selectOption(board)
  await card.getByLabel('Approved display name',{exact:true}).first().fill('Reviewed requester')
  await card.getByRole('button',{name:'Approve and publish',exact:true}).click()
  await review.getByText('Approved wording is now public.').waitFor()
  await shot(review,'approve',width)
  await page.goto(origin+`/portal/feedback/${slug}`)
  // Submission records the author's vote; remove and restore it through the mounted controls.
  await page.getByRole('button',{name:'Remove vote',exact:true}).click()
  await page.getByText('Vote removed.',{exact:true}).waitFor()
  await page.getByRole('button',{name:'Vote',exact:true}).click()
  await page.getByText('Vote saved.',{exact:true}).waitFor()
  await shot(page,'vote',width)
  await page.getByRole('button',{name:'Follow',exact:true}).click()
  await page.getByText('Following with email permission.',{exact:true}).waitFor()
  await shot(page,'follow',width)
  await page.getByLabel('Add a comment',{exact:true}).fill('Monthly scheduling would remove a repeated manual step.')
  await page.getByRole('button',{name:'Send comment for review',exact:true}).click()
  await page.getByText('Your comment is awaiting review.',{exact:true}).waitFor()
  await shot(page,'comment',width)
  await review.reload()
  await openRequestControls(card)
  const comment=card.locator('form').filter({has:review.getByRole('heading',{name:'Comment',exact:true})})
  await shot(review,'comment-approval-ready',width)
  await comment.getByLabel('Approved display name',{exact:true}).fill('Reviewed requester')
  await comment.getByRole('button',{name:'Approve comment',exact:true}).click()
  await comment.waitFor({state:'detached'})
  await openRequestControls(card);await shot(review,'comment-approved',width)
  const status=card.locator('form').filter({has:review.getByRole('heading',{name:'Publish status update',exact:true})})
  await status.locator('select[name=status]').selectOption('under_review')
  await status.getByRole('textbox',{name:/^Public update\b/}).fill('We are reviewing the monthly scheduling workflow.')
  await status.getByLabel('Pin above comments',{exact:true}).check()
  await status.getByRole('button',{name:'Publish status update',exact:true}).click()
  await page.reload();await page.getByText('We are reviewing the monthly scheduling workflow.',{exact:true}).waitFor()
  await page.getByText('Monthly scheduling would remove a repeated manual step.',{exact:true}).waitFor()
  await shot(page,'status',width)
  await page.goto(origin+'/portal/feedback/activity');await page.getByRole('heading',{name:`Scheduled exports ${width} ${unique}`,exact:true}).waitFor();await shot(page,'your-feedback',width)
  await page.goto(origin+'/portal/feedback');await page.getByLabel('Search feedback',{exact:true}).fill('Scheduled exports');await page.locator('select[name=status]').selectOption('under_review');await page.getByRole('button',{name:'Search',exact:true}).click();await page.getByRole('heading',{name:`Scheduled exports ${width} ${unique}`,exact:true}).waitFor();await shot(page,'search-filter',width)
  await requester.close();await operator.close()
 }
 harness.assertNoRateLimits()
 harness.assertNoBrowserDiagnostics()
 await manifest('manifest',errors,[],origin)
 await proveKeyboardJourney(browser)
}catch(error){for(const context of browser.contexts())for(const page of context.pages()){console.error('Failure page: '+await page.locator('body').innerText());await page.screenshot({path:process.env.PENNY_EVIDENCE+'/failure-'+page.viewportSize().width+'-'+browser.contexts().indexOf(context)+'.png',fullPage:true})}throw error}finally{await browser.close();await runtime?.close()}
