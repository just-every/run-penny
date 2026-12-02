import assert from 'node:assert/strict'
import {execFile} from 'node:child_process'
import {copyFile, chmod, mkdtemp, readFile, rm, writeFile} from 'node:fs/promises'
import {join} from 'node:path'
import {tmpdir} from 'node:os'
import {setTimeout as delay} from 'node:timers/promises'
import {promisify} from 'node:util'
import {moderationJourney} from './moderation-runtime.mjs'

const execute = promisify(execFile)
const fixture = new URL('../fixtures/imports/canny-harbor/', import.meta.url)
const load = async name => JSON.parse(await readFile(new URL(name, fixture), 'utf8'))
const source = await load('source.json')
const destinationTables = {
 boards: 'boards', categories: 'request_categories', tags: 'tags', users: 'requesters',
 posts: 'requests', comments: 'request_comments', votes: 'request_vote_contributions',
 companies: 'accounts', entries: 'releases', statusChanges: 'request_status_updates', merges: 'request_merges',
}
const effectTables = ['notification_outbox','rer_mail_development_outbox','notification_events','notification_intents','penny_integration_events','request_follows','requester_addresses','oa_operators']
const collection = kind => ['comments','votes','statusChanges'].includes(kind) ? 'items' : kind

await moderationJourney('canny-move-in', async ({origin,runtime,operator,json,send,pageFor}) => {
 const work = await mkdtemp(join(tmpdir(),'penny-canny-move-in-'))
 try {
  assert.ok(operator.Cookie.startsWith('operator_session_local_'+new URL(origin).port+'='))
  await writeFile(join(work,'session.json'),JSON.stringify({cookie:operator.Cookie}),{mode:0o600})
  for(const name of ['source.json',...source.files.map(file=>file.path)]){
   await copyFile(new URL(name,fixture),join(work,name))
   await chmod(join(work,name),0o600)
  }
  const cli = async (action,...args) => JSON.parse((await execute(process.execPath,[
   'scripts/feedback-command.mjs',action,'--origin',origin,'--session-file',join(work,'session.json'),...args,
  ],{timeout:150_000,maxBuffer:16*1024*1024})).stdout)
  const sourceFiles = ['--source',join(work,'source.json')]
  const previewFile = join(work,'preview.json')
  const counts = async tables => Object.fromEntries(await Promise.all(tables.map(async table=>[table,await runtime.db.prepare('SELECT COUNT(*) AS n FROM '+table).first('n')])))
  const productTables = [...Object.values(destinationTables),'request_votes','evidence_items']
  const before = await counts([...productTables,...effectTables])
  const sourceCounts = {}
  for(const file of source.files) sourceCounts[file.kind] = (sourceCounts[file.kind]??0)+(await load(file.path))[collection(file.kind)].length

  const started = performance.now()
  const plan = await cli('preview',...sourceFiles,'--out',previewFile)
  const previewed = performance.now()
  assert.equal(plan.counts.rejected,0)
  assert.equal(plan.counts.duplicates,1)
  const savedPreview = JSON.parse(await readFile(previewFile,'utf8'))
  assert.deepEqual(savedPreview.diagnostics.filter(issue=>issue.code==='PARTIAL_HISTORY').map(issue=>issue.location.artifact),['votes-01.json','votes-02.json'])
  assert.deepEqual(await counts([...productTables,...effectTables]),before)
  const fingerprint = ['--fingerprint',plan.fingerprint]
  let job = await cli('apply',...sourceFiles,...fingerprint)
  const jobArgs = ['--job',job.id]
  const deadline = performance.now()+120_000
  while(job.state!=='completed'){
   assert.ok(['queued','applying','preparing'].includes(job.state),`Unexpected import state ${job.state}`)
   assert.ok(performance.now()<deadline,`Import stopped at ${job.checkpoint} of ${job.total}`)
   await delay(200)
   job = await cli('resume',...jobArgs)
  }
  const applied = performance.now()
  const receipt = await cli('receipt',...jobArgs)
  const final = await counts([...productTables,...effectTables])
  assert.equal(receipt.phase,'completed')
  assert.deepEqual(receipt.effects,{mail:0,notifications:0})
  for(const table of effectTables)assert.equal(final[table],before[table],table)
  assert.equal(runtime.outbox.length,0)
  const report = []
  for(const item of receipt.sources){
   const sourceTotal = sourceCounts[item.kind]??(item.kind==='merges'?1:0)
   assert.equal(item.read+item.generated,sourceTotal,item.kind)
   const table = destinationTables[item.kind]
   const carried = final[table]-before[table]
   const skipped = item.skipped.reduce((total,value)=>total+value.count,0)
   assert.equal(item.applied,carried,item.kind)
   assert.equal(carried+skipped,sourceTotal,item.kind)
   report.push([item.kind,sourceTotal,carried,skipped].join('/'))
  }
  assert.equal(report.length,Object.keys(destinationTables).length)
  const duplicate = (await load('votes-03.json')).items[0]
  const expectedSkips = [['votes',duplicate.id,'votes-03.json']]
  for(const post of (await load('posts.json')).posts)for(const merge of post.mergeHistory??[]){
   expectedSkips.push(['merges','canny-merge:'+merge.post.id,'posts.json'])
  }
  for(const file of source.files.filter(file=>['companies','entries','statusChanges'].includes(file.kind))){
   for(const row of (await load(file.path))[collection(file.kind)])expectedSkips.push([file.kind,row.id,file.name])
  }
  assert.deepEqual(receipt.skippedRows.map(row=>[row.kind,row.sourceId,row.artifact]).sort(),expectedSkips.sort())
  assert.ok(receipt.skippedRows.every(row=>row.reason?.trim()))
  assert.deepEqual(savedPreview.receipt.skippedRows,receipt.skippedRows)
  const originalsFile=join(work,'originals.json')
  await cli('originals',...jobArgs,'--out',originalsFile)
  const originals=new Map(JSON.parse(await readFile(originalsFile,'utf8')).map(file=>[file.name,file.original]))
  for(const file of source.files){
   const original=originals.get(file.name)
   assert.equal(original?.status,'retained',file.name)
   assert.equal(Buffer.compare(Buffer.from(original.base64,'base64'),await readFile(new URL(file.path,fixture))),0,file.name)
  }
  assert.equal(final.request_votes-before.request_votes,240)
  assert.equal(final.evidence_items-before.evidence_items,60)
  assert.equal(receipt.omissions.some(item=>item.kind==='posts'&&item.field==='imageURLs'),true)
  assert.equal(receipt.omissions.some(item=>item.kind==='users'&&item.field==='isAdmin'),true)
  const snapshot = async () => Promise.all([...productTables,...effectTables,'feedback_import_records','ik_jobs','ik_d1_streams'].map(async table => {
   const {results} = await runtime.db.prepare('SELECT * FROM '+table).all()
   return results.map(row=>JSON.stringify(row)).sort()
  }))
  const imported = await snapshot()
  assert.deepEqual(await cli('apply',...sourceFiles,...fingerprint),job)
  assert.deepEqual(await cli('receipt',...jobArgs),receipt)
  assert.deepEqual(await snapshot(),imported)
  const replayed = performance.now()
  console.log(`canny-move-in counts (kind/in/carried/skipped): ${report.join(' ')}`)
  console.log(`canny-move-in stage ms: preview=${Math.round(previewed-started)} apply=${Math.round(applied-previewed)} receipt+replay=${Math.round(replayed-applied)}`)

  const owner = await pageFor({cookie:operator.Cookie})
  await owner.goto(origin+'/app/data')
  await owner.getByRole('heading',{name:'Move saved feedback in',exact:true}).waitFor()
  const visitor = await pageFor()
  const posts = (await load('posts.json')).posts
  const categoryNames = new Map((await load('categories.json')).categories.map(category=>[category.id,category.name]))
  // Samples include long Unicode text, a deleted author, a title-only post,
  // and two posts with the same title but different statuses and categories.
  for(const post of posts.slice(0,5)){
   const row = await runtime.db.prepare(`SELECT r.id,r.slug,r.title,r.description,r.created_at created,r.public_state status,
    b.slug boardSlug,b.name boardName,c.name category,p.name parent,u.display_name author
    FROM feedback_import_records f JOIN requests r ON r.id=f.target_id JOIN boards b ON b.id=r.board_id
    LEFT JOIN request_categories c ON c.id=r.category_id LEFT JOIN request_categories p ON p.id=c.parent_id
    LEFT JOIN requesters u ON u.id=r.author_requester_id WHERE f.target_kind='posts' AND f.source_id=?`).bind(post.id).first()
   const expected = {title:post.title,description:post.details,created:post.created,status:source.statuses[post.status],boardName:post.board.name,category:post.category.name,parent:categoryNames.get(post.category.parentID)??null,author:post.author?.name??null}
   for(const [field,value] of Object.entries(expected))assert.equal(row[field],value,post.id+' '+field)
   const portal = '/portal/feedback/'+row.slug
   await send('/api/public/requests/'+row.slug,undefined,{},'GET',404)
   await owner.goto(origin+'/app/moderation?item='+row.id)
   await owner.getByText(post.title,{exact:true}).first().waitFor()
   await json('/api/operator/requests/'+row.slug+'/moderate',{
    verdict:'approved', ...(post.author?{publicAuthorDisplayName:post.author.name}:{}),
   },operator)
   const publicRecord = await json('/api/public/requests/'+row.slug)
   assert.deepEqual([publicRecord.title,publicRecord.description,publicRecord.status,publicRecord.authorDisplayName,publicRecord.board.name,publicRecord.category.name,publicRecord.category.parent?.name??null],
    [post.title,post.details,expected.status,expected.author,post.board.name,post.category.name,expected.parent])
   assert.equal(publicRecord.voteCount,post.score)
   assert.equal(publicRecord.commentCount,0)
   assert.deepEqual(publicRecord.attachments,[])
   await visitor.goto(origin+portal)
   await visitor.getByRole('heading',{name:post.title,exact:true}).waitFor()
  }

  const comments = (await load('comments.json')).items.slice(0,3)
  const ids = []
  for(const comment of comments){
   const row = await runtime.db.prepare(`SELECT c.id,c.body,c.created_at created,c.historical_private private,
    c.historical_parent_id parent,u.display_name author,r.slug FROM feedback_import_records f JOIN request_comments c ON c.id=f.target_id
    JOIN requesters u ON u.id=c.requester_id JOIN requests r ON r.id=c.request_id WHERE f.target_kind='comments' AND f.source_id=?`).bind(comment.id).first()
   assert.deepEqual([row.body,row.created,row.author,row.parent,row.private],[comment.value,comment.created,comment.author.name,comment.parentID?ids[0]:null,Number(comment.internal)])
   ids.push(row.id)
   await send('/api/operator/comments/'+row.id+'/moderate',{verdict:'approved',publicAuthorDisplayName:comment.author.name},operator,'POST',comment.internal?409:200)
   const request = await json('/api/public/requests/'+row.slug)
   const visible = request.comments.find(item=>item.id===row.id)
   if(comment.internal)assert.equal(visible,undefined)
   else assert.deepEqual([visible.body,visible.author.displayName],[comment.value,comment.author.name])
  }
  assert.equal(runtime.outbox.length,0)
 } finally { await rm(work,{recursive:true,force:true}) }
})
