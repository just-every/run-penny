import assert from 'node:assert/strict'
import { expect } from '@playwright/test'
import { moderationJourney } from './moderation-runtime.mjs'

await moderationJourney('product-objectives', async ({runtime, origin, operator, json, pageFor, capture}) => {
 const hierarchy = '/api/operator/hierarchy'
 const product = await json(`${hierarchy}/product`, {name:'Harbor Platform'}, operator, 'POST', 201)
 const component = await json(`${hierarchy}/component`, {name:'Reporting', parentId:product.id}, operator, 'POST', 201)
 const createFeature = name => json(`${hierarchy}/feature`, {name, parentId:component.id}, operator, 'POST', 201)
 const [feature] = await Promise.all([createFeature('Scheduled reports'), createFeature('Unlinked exports')])
 const decisionName = 'Choose a reporting cadence'
 const decision = await json('/api/operator/decisions', {question:decisionName}, operator, 'POST', 201)
 const newItem = async (id, title, decisionId = null) => {
  const now = new Date().toISOString()
  await runtime.db.prepare("INSERT INTO roadmap_items(id,slug,title,summary,status,decision_id,created_at,updated_at) VALUES(?,?,?,'Reporting delivery','planned',?,?,?)")
   .bind(id, id, title, decisionId, now, now).run()
  return id
 }
 const delivery = await newItem('01J00000000000000000000001', 'Scheduled delivery', decision.id)
 const unlinked = 'Manual export delivery'
 await newItem('01J00000000000000000000002', unlinked)
 await json(`${hierarchy}/feature/${feature.id}/link`, {kind:'roadmap', targetId:delivery, linked:true}, operator, 'PUT')
 const comparison = await json('/api/operator/prioritisation', {name:'Reporting comparison', entity:'features'}, operator, 'POST', 201)
 const publicTitle = 'Scheduled reporting'
 const {settings} = await json('/api/operator/settings/status-roadmap', undefined, operator)
 await json('/api/operator/settings/status-roadmap', {...settings, source:'approved_items'}, operator, 'PUT')
 await json(`/api/operator/roadmap/${delivery}/approve`, {publicTitle, publicSummary:'Reports on a schedule.', boardSlug:'finance', requestIds:[]}, operator)
 const [publicItem] = await json('/api/public/roadmap')
 assert.equal(publicItem.title, publicTitle)

 const page = await pageFor({cookie:operator.Cookie})
 const initialName = 'Private retention objective'
 const objectiveName = 'Private reporting retention objective'
 await page.goto(origin+'/app/features', {waitUntil:'networkidle'})
 const create = page.getByRole('form', {name:'Create objective', exact:true})
 await create.getByLabel('Objective name').fill(initialName)
 await create.getByLabel('Objective owner').selectOption({label:'Maya Patel'})
 await create.getByLabel('Start date').fill('2027-01-01')
 await create.getByLabel('End date').fill('2027-03-31')
 await create.getByRole('button', {name:'Add key result'}).click()
 await create.getByLabel('Key result name').fill('Reports delivered on time')
 await create.getByLabel('Target', {exact:true}).fill('90%')
 await create.getByRole('button', {name:'Create objective', exact:true}).click()
 const initial = page.getByRole('article', {name:initialName, exact:true})
 await expect(initial.getByRole('list', {name:'Key results'})).toContainText('90%')
 await initial.locator('summary').filter({hasText:/^Edit objective$/}).click()
 const edit = initial.getByRole('form', {name:'Edit objective', exact:true})
 await edit.getByLabel('Objective name').fill(objectiveName)
 await edit.getByLabel('Target', {exact:true}).fill('97%')
 await edit.getByRole('button', {name:'Save changes', exact:true}).click()
 const objective = page.getByRole('article', {name:objectiveName, exact:true})
 await expect(objective.getByRole('list', {name:'Key results'})).toContainText('97%')

 await objective.locator('summary').filter({hasText:/^Manage objective links$/}).click()
 const linkForm = objective.getByRole('form', {name:'Manage objective links', exact:true})
 for (const [kind, label, id, title] of [
  ['feature','Feature',feature.id,'Harbor Platform / Reporting / Scheduled reports'],
  ['decision','Decision',decision.id,decisionName],
  ['roadmap','Roadmap item',delivery,'Scheduled delivery'],
 ]) {
  await linkForm.getByLabel('Record type').selectOption(kind)
  await linkForm.getByLabel(label, {exact:true}).selectOption(id)
  await linkForm.getByRole('button', {name:'Save link', exact:true}).click()
  await expect(objective.getByRole('link', {name:title, exact:true})).toBeVisible()
 }
 await page.reload({waitUntil:'networkidle'})
 await expect(objective).toContainText('Maya Patel · 2027-01-01 to 2027-03-31')
 for (const title of ['Scheduled delivery',decisionName,'Harbor Platform / Reporting / Scheduled reports']) {
  await expect(objective.getByRole('link', {name:title, exact:true})).toBeVisible()
 }
 await capture(page, 'linked-objective', objective)
 const objectives = await json('/api/operator/objectives', undefined, operator)
 assert.deepEqual(objectives.map(({name,features}) => ({name,features})), [{name:objectiveName,features:[{id:feature.id,name:'Scheduled reports'}]}])
 const secondName = 'Reporting reliability'
 const second = await json(`${hierarchy}/objectives`, {
  name: secondName, ownerId: (await json(`${hierarchy}/objectives`, undefined, operator)).owners[0].id,
  startsOn: '2027-01-01', endsOn: '2027-06-30',
 }, operator, 'POST', 201)
 await json(`${hierarchy}/objectives/${second.id}/link`, {kind:'feature', targetId:feature.id, linked:true}, operator, 'PUT')

 await page.goto(origin+`/app/prioritisation?view=${comparison.id}`, {waitUntil:'networkidle'})
 const results = page.getByRole('list', {name:'Ranked comparison'})
 await expect(results.getByRole('heading')).toHaveText(['1. Scheduled reports','2. Unlinked exports'])
 const filter = page.getByRole('form', {name:'Filter comparison'})
 await filter.getByLabel('Objective', {exact:true}).selectOption({label:objectiveName})
 await filter.getByRole('button', {name:'Apply objective filter'}).click()
 await expect(results.getByRole('heading')).toHaveText(['1. Scheduled reports'])
 await page.reload({waitUntil:'networkidle'})
 await expect(results.getByRole('heading')).toHaveText(['1. Scheduled reports'])
 await capture(page, 'filtered-comparison')
 await filter.getByLabel('Objective', {exact:true}).selectOption('')
 await filter.getByLabel('Group by', {exact:true}).selectOption('objective')
 await filter.getByRole('button', {name:'Apply objective filter'}).click()
 const comparisonGroup = name => page.getByRole('region', {name, exact:true})
 for (const name of [objectiveName, secondName]) {
  await expect(comparisonGroup(name).getByRole('list')).toContainText('1. Scheduled reports')
 }
 await expect(comparisonGroup('No objective').getByRole('list')).toContainText('2. Unlinked exports')
 await page.reload({waitUntil:'networkidle'})
 await expect(filter.getByLabel('Group by', {exact:true})).toHaveValue('objective')
 await expect(comparisonGroup(secondName)).toContainText('Scheduled reports')
 await filter.getByLabel('Objective', {exact:true}).selectOption({label:secondName})
 await filter.getByRole('button', {name:'Apply objective filter'}).click()
 await expect(comparisonGroup(secondName)).toContainText('Scheduled reports')
 await expect(comparisonGroup(objectiveName)).toHaveCount(0)
 await expect(comparisonGroup('No objective')).toHaveCount(0)

 await page.goto(origin+'/app/roadmap', {waitUntil:'networkidle'})
 await page.getByLabel('Group by', {exact:true}).selectOption('objective')
 await page.getByRole('button', {name:'Apply filters', exact:true}).click()
 const group = page.getByRole('region', {name:objectiveName, exact:true})
 await expect(group.getByRole('heading', {name:'Scheduled delivery', exact:true})).toHaveCount(1)
 const alternate = page.getByRole('region', {name:secondName, exact:true})
 await expect(alternate.getByRole('link', {name:'Scheduled delivery', exact:true})).toHaveAttribute('href', `#roadmap-${delivery}`)
 await alternate.getByRole('link', {name:'Scheduled delivery', exact:true}).click()
 await expect(page.locator(`#roadmap-${delivery}`)).toBeInViewport()
 await expect(page.locator('form[aria-label="Edit internal record"]')).toHaveCount(2)
 await expect(group.getByRole('link', {name:'Scheduled reports', exact:true})).toBeVisible()
 await expect(page.getByRole('region', {name:'No objective', exact:true})).toContainText(unlinked)
 await page.getByLabel('Objective', {exact:true}).selectOption({label:objectiveName})
 await page.getByRole('button', {name:'Apply filters', exact:true}).click()
 await expect(page.getByRole('heading', {name:unlinked, exact:true})).toHaveCount(0)
 await page.reload({waitUntil:'networkidle'})
 await expect(group.getByRole('heading', {name:'Scheduled delivery', exact:true})).toBeVisible()
 await expect(page.getByRole('heading', {name:unlinked, exact:true})).toHaveCount(0)
 await capture(page, 'grouped-roadmap', group)
 await page.setViewportSize({width:390,height:844})
 await capture(page, 'grouped-roadmap')
 await page.goto(origin+'/app/features', {waitUntil:'networkidle'})
 await capture(page, 'linked-objective')
 await page.goto(origin+`/app/prioritisation?view=${comparison.id}`, {waitUntil:'networkidle'})
 await capture(page, 'comparison-controls')

 assert.deepEqual(await json('/api/public/roadmap'), [publicItem])
 assert.deepEqual(await json(`/api/public/roadmap/${publicItem.slug}`), publicItem)
 const visitor = await pageFor()
 for (const path of ['/portal/roadmap', `/portal/roadmap/${publicItem.slug}`]) {
  await visitor.goto(origin+path, {waitUntil:'networkidle'})
  await expect(visitor.getByRole('heading', {name:publicTitle, exact:true})).toBeVisible()
  for (const privateText of [objectiveName, 'Reports delivered on time', '97%', decisionName]) assert.ok(!(await visitor.content()).includes(privateText))
 }
 assert.equal((await fetch(origin+'/api/operator/objectives')).status,401)
})
