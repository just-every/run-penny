import test from 'node:test'
import assert from 'node:assert/strict'
import {mkdtemp,readFile,readdir,rm,stat,writeFile} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {execFile} from 'node:child_process'
import {promisify} from 'node:util'
const run=promisify(execFile),script=new URL('../../scripts/feedback/take-out.mjs',import.meta.url).pathname,at='2027-02-01T09:00:00.000Z'
const users=JSON.stringify({items:[{id:'old-ada',name:'Ada',email:'ada@example.com'}]})
const rows={
 boards:[{id:'b1',name:'Ideas',visibility:'public'},{id:'b2',name:'Sales asks',visibility:'internal'}],
 requesters:[{id:'ada',display_name:'Ada',created_at:at},{id:'ben',display_name:'Ben',created_at:at},{id:'cy',display_name:'Cy',created_at:at}],
 requester_addresses:[{requester_id:'ben',email:'ben@example.com',verified_at:at}],
 requests:[{id:'r1',board_id:'b1',title:'=1+1',description:'Line one\nline "two"',public_state:'open',latest_status_source:'roadmap',moderation_state:'approved',author_requester_id:'ada',created_at:at},{id:'r2',board_id:'b2',title:'Quiet ask',description:'Private',public_state:'open',moderation_state:'approved',author_requester_id:'cy',created_at:at}],
 roadmap_items:[{id:'i1',status:'in_progress'}],roadmap_publications:[{roadmap_item_id:'i1',approved_at:at}],roadmap_request_mappings:[{roadmap_item_id:'i1',request_id:'r1',approved_at:at}],
 request_votes:[{request_id:'r1',requester_id:'ada',created_at:at},{request_id:'r1',requester_id:'ben',created_at:at}],
 request_comments:[{id:'c1',request_id:'r1',requester_id:'ben',body:'Yes please',moderation_state:'approved',historical_private:0,created_at:at},{id:'c2',request_id:'r1',requester_id:'ada',body:'Do not tell them',moderation_state:'awaiting_review',historical_private:1,created_at:at}],
 requester_update_permissions:[{request_id:'r1',requester_id:'ben',granted_at:at},{request_id:'r2',requester_id:'ben',granted_at:at,revoked_at:at}],
 accounts:[{id:'a1',name:'Known',revenue_cents:12050},{id:'a2',name:'Unknown',revenue_cents:null}],requester_account_links:[{requester_id:'ada',account_id:'a1'}],
 feedback_import_records:[{target_id:'ada',source_id:'old-ada'}],
 feedback_import_bundles:[{id:'bundle',originals_json:JSON.stringify([{name:'users.json',chunks:2}])}],
 feedback_import_original_chunks:[{bundle_id:'bundle',artifact:0,ordinal:1,bytes:Buffer.from(users).toString('base64').slice(8)},{bundle_id:'bundle',artifact:0,ordinal:0,bytes:Buffer.from(users).toString('base64').slice(0,8)}],
}
const archive=(closing=true)=>[{kind:'manifest',product:'just-every/penny'},{kind:'part',items:Object.entries(rows).flatMap(([table,list])=>list.map(row=>({kind:'row',table,row})))},...(closing?[{kind:'closing',partCount:1}]:[])].map(value=>JSON.stringify(value)).join('\n')+'\n'

test('[DATA-001] an exported workspace becomes tables another service can read, with nobody signed up for mail they did not agree to',async()=>{
 const dir=await mkdtemp(join(tmpdir(),'penny-take-out-'))
 try{
  const file=join(dir,'penny.rer'),out=join(dir,'out'),read=name=>readFile(join(out,name),'utf8');await writeFile(file,archive())
  const counts=JSON.parse((await run(process.execPath,[script,file,out])).stdout);assert.deepEqual([counts.rows['requests.csv'],counts.rows['votes.csv'],counts.rows['comments.csv'],counts.savedFiles],[2,2,2,1])
  const requests=await read('requests.csv');assert.match(requests,/"'=1\+1","Line one\nline ""two""","Ideas","public"/);assert.match(requests,/"in_progress"/);assert.match(requests,/"Quiet ask","Private","Sales asks","internal"/)
  assert.match(await read('comments.csv'),/"Yes please","public"/);assert.match(await read('comments.csv'),/"Do not tell them","private"/)
  const people=await read('people.csv');assert.match(people,/"ada","Ada","ada@example.com","Known","saved files, no permission to email"/);assert.match(people,/"ben","Ben","ben@example.com","","verified in Penny"/);assert.match(people,/"cy","Cy","","",""/)
  const agreed=await read('update-subscriptions.csv');assert.equal(agreed.trim().split('\r\n').length,2);assert.match(agreed,/"r1","=?'?=1\+1","ben"/)
  const companies=await read('companies.csv');assert.match(companies,/"Known","120.50"/);assert.match(companies,/"Unknown",""/)
  assert.equal(await read('saved-files/bundle/users.json'),users)
  for(const name of await readdir(out))assert.equal((await stat(join(out,name))).mode&0o077,0)
  await assert.rejects(run(process.execPath,[script,file,out]),/Nothing is overwritten/)
  await writeFile(file,archive(false));await assert.rejects(run(process.execPath,[script,file,join(dir,'again')]),/archive is incomplete/);assert.ok(!(await readdir(dir)).includes('again'))
 }finally{await rm(dir,{recursive:true,force:true})}
})
