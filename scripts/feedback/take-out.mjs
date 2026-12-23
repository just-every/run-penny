#!/usr/bin/env node
// Turn an exported workspace archive into tables another service can read, and
// hand back the files an earlier move brought in. It reads one local file,
// contacts nothing and changes nothing in Penny.
import {mkdir,readFile,writeFile} from 'node:fs/promises'
import {join,resolve,basename} from 'node:path'
import {pathToFileURL} from 'node:url'
import {parseArgs} from 'node:util'

class TakeOutError extends Error {}
// The same rule as Penny's own CSV downloads: a leading formula sign is quoted, so a spreadsheet never runs a customer's text.
const cell=value=>{const text=value==null?'':String(value);return '"'+(/^\s*[=+@\-\t\r]/.test(text)?"'"+text:text).replaceAll('"','""')+'"'}
const csv=(columns,rows)=>[columns.map(cell).join(','),...rows.map(row=>columns.map(column=>cell(row[column])).join(','))].join('\r\n')+'\r\n'

export function archiveTables(text) {
 const tables=new Map();let manifest,parts=0,closing
 for(const line of text.split('\n')){
  if(!line)continue
  let entry;try{entry=JSON.parse(line)}catch{throw new TakeOutError('This is not a complete Penny archive. Choose the penny.rer file from Export workspace.')}
  if(entry.kind==='manifest')manifest=entry
  else if(entry.kind==='closing')closing=entry
  else if(entry.kind==='part'){parts++;for(const item of entry.items)if(item.kind==='row'){if(!tables.has(item.table))tables.set(item.table,[]);tables.get(item.table).push(item.row)}}
 }
 if(manifest?.product!=='just-every/penny')throw new TakeOutError('This is not a Penny workspace archive. Choose the penny.rer file from Export workspace.')
 if(!closing||closing.partCount!==parts)throw new TakeOutError('The archive is incomplete. Download it again before you rely on it.')
 return name=>tables.get(name)??[]
}

/** Saved files hold the addresses of imported people. Penny's own tables never do. */
function savedFiles(rows) {
 const found=[]
 for(const bundle of rows('feedback_import_bundles')){
  const names=JSON.parse(bundle.originals_json),chunks=rows('feedback_import_original_chunks').filter(row=>row.bundle_id===bundle.id)
  names.forEach((file,artifact)=>{
   const own=chunks.filter(row=>row.artifact===artifact).sort((a,b)=>a.ordinal-b.ordinal)
   if(own.length!==file.chunks)throw new TakeOutError('A saved import file is incomplete in this archive. Download it again before you rely on it.')
   if(own.length)found.push({bundle:bundle.id,name:basename(file.name),bytes:Buffer.from(own.map(row=>row.bytes).join(''),'base64')})
  })
 }
 return found
}
function savedAddresses(files) {
 const addresses=new Map(),walk=value=>{
  if(!value||typeof value!=='object')return
  if(!Array.isArray(value)&&typeof value.id==='string'&&typeof value.email==='string'&&value.email)addresses.set(value.id,value.email)
  for(const child of Object.values(value))walk(child)
 }
 for(const file of files){try{walk(JSON.parse(file.bytes.toString('utf8')))}catch{/* A saved CSV is handed back as it is. */}}
 return addresses
}

export function takeOut(text) {
 const rows=archiveTables(text),files=savedFiles(rows),addresses=savedAddresses(files),by=(list,key='id')=>new Map(list.map(row=>[row[key],row]))
 const source=by(rows('feedback_import_records'),'target_id'),boards=by(rows('boards')),people=by(rows('requesters')),operators=by(rows('operators')),requests=by(rows('requests')),accounts=by(rows('accounts')),tags=by(rows('tags')),statuses=by(rows('request_internal_statuses')),categories=by(rows('request_categories'))
 const held=new Map(rows('requester_addresses').toSorted((a,b)=>Number(!!a.verified_at)-Number(!!b.verified_at)).map(row=>[row.requester_id,row]))
 const oldId=id=>source.get(id)?.source_id??'',email=id=>held.get(id)?.email??addresses.get(oldId(id))??''
 const group=(list,key,value)=>{const all=new Map();for(const row of list){if(!all.has(row[key]))all.set(row[key],[]);all.get(row[key]).push(value(row))}return all}
 const companies=group(rows('requester_account_links'),'requester_id',row=>accounts.get(row.account_id)?.name??''),labels=group(rows('request_tag_assignments'),'request_id',row=>tags.get(row.tag_id)?.name??''),votes=group(rows('request_votes'),'request_id',row=>row)
 const importance=new Map(rows('penny_vote_importance').map(row=>[row.request_id+'\0'+row.requester_id,row.importance])),proxy=new Map(rows('penny_proxy_votes').map(row=>[row.request_id+'\0'+row.requester_id,row.source]))
 const person=id=>({person_id:id??'',name:people.get(id)?.display_name??'',email:id?email(id):'',company:(companies.get(id)??[]).join('; ')}),title=id=>requests.get(id)?.public_title??requests.get(id)?.title??''
 // The status people see: an approved, public roadmap item can speak for a request, as in the penny_request_status view.
 const publicItems=new Set(rows('roadmap_publications').filter(row=>row.approved_at&&!row.withdrawn_at&&(!row.board_id||boards.get(row.board_id)?.visibility==='public'&&!boards.get(row.board_id).archived_at)).map(row=>row.roadmap_item_id)),items=by(rows('roadmap_items').filter(row=>row.status!=='dropped'))
 const roadmap=new Map(rows('roadmap_request_mappings').filter(row=>row.approved_at&&!row.withdrawn_at&&publicItems.has(row.roadmap_item_id)&&items.has(row.roadmap_item_id)).map(row=>[row.request_id,items.get(row.roadmap_item_id).status]))
 const status=row=>{const mapped=roadmap.get(row.id);return mapped&&row.latest_status_source==='roadmap'&&!['declined','withdrawn','unpublished'].includes(row.public_state)?mapped==='exploring'?'under_review':mapped:row.public_state}
 const muted=new Set(rows('request_follows').filter(row=>row.muted_at).map(row=>row.request_id+'\0'+row.requester_id))
 const personColumns=['person_id','name','email','company']
 const tables={
  'requests.csv':[['request_id','title','description','board','board_visibility','category','status','own_status','estimated_date','moderation','votes','tags','merged_into','withdrawn_at','author_id','author','author_email','created_at','published_at','old_id'],rows('requests').map(row=>({
   request_id:row.id,title:row.public_title??row.title,description:row.public_description??row.description,board:boards.get(row.board_id)?.name,board_visibility:boards.get(row.board_id)?.visibility,category:categories.get(row.category_id)?.name,
   status:status(row),own_status:statuses.get(row.internal_status_id)?.name,estimated_date:row.public_eta,moderation:row.moderation_state,votes:(votes.get(row.id)??[]).length,tags:(labels.get(row.id)??[]).join('; '),merged_into:row.merged_into_request_id,withdrawn_at:row.withdrawn_at,
   author_id:row.author_requester_id??row.author_operator_id,author:people.get(row.author_requester_id)?.display_name??operators.get(row.author_operator_id)?.display_name,author_email:row.author_requester_id?email(row.author_requester_id):operators.get(row.author_operator_id)?.email,created_at:row.created_at,published_at:row.published_at,old_id:oldId(row.id)}))],
  'votes.csv':[['request_id','request',...personColumns,'importance','recorded_from','voted_at'],rows('request_votes').map(row=>({request_id:row.request_id,request:title(row.request_id),...person(row.requester_id),importance:importance.get(row.request_id+'\0'+row.requester_id),recorded_from:proxy.get(row.request_id+'\0'+row.requester_id),voted_at:row.created_at}))],
  'comments.csv':[['comment_id','request_id','request',...personColumns,'text','visibility','reply_to','written_at','old_id'],rows('request_comments').map(row=>({comment_id:row.id,request_id:row.request_id,request:title(row.request_id),...person(row.requester_id),...(row.operator_id?{person_id:row.operator_id,name:operators.get(row.operator_id)?.display_name,email:operators.get(row.operator_id)?.email}:{}),
   text:row.body,visibility:row.historical_private?'private':row.moderation_state==='approved'?'public':row.moderation_state,reply_to:row.historical_parent_id,written_at:row.created_at,old_id:oldId(row.id)}))],
  'people.csv':[[...personColumns,'email_source','verified_at','blocked_at','created_at','old_id'],rows('requesters').map(row=>({...person(row.id),email_source:held.has(row.id)?held.get(row.id).verified_at?'verified in Penny':'in Penny, not verified':email(row.id)?'saved files, no permission to email':'',verified_at:held.get(row.id)?.verified_at,blocked_at:row.blocked_at,created_at:row.created_at,old_id:oldId(row.id)}))],
  'update-subscriptions.csv':[['request_id','request',...personColumns,'granted_at'],rows('requester_update_permissions').filter(row=>!row.revoked_at&&!row.suppressed_at&&!held.get(row.requester_id)?.suppressed_at&&!muted.has(row.request_id+'\0'+row.requester_id)).map(row=>({request_id:row.request_id,request:title(row.request_id),...person(row.requester_id),granted_at:row.granted_at}))],
  'status-updates.csv':[['request_id','request','status','text','published_at'],rows('request_status_updates').map(row=>({request_id:row.request_id,request:title(row.request_id),status:row.public_status,text:row.body,published_at:row.published_at??row.created_at}))],
  'private-notes.csv':[['request_id','request','written_by','text','written_at'],rows('request_notes').map(row=>({request_id:row.request_id,request:title(row.request_id),written_by:operators.get(row.operator_id)?.display_name,text:row.body,written_at:row.created_at}))],
  'companies.csv':[['company_id','name','revenue','renewal_date','health','old_id'],rows('accounts').map(row=>({company_id:row.id,name:row.name,revenue:row.revenue_cents==null?'':(row.revenue_cents/100).toFixed(2),renewal_date:row.renewal_date,health:row.health,old_id:oldId(row.id)}))],
 }
 return {tables,files}
}

export async function takeOutCommand(argv) {
 let given;try{given=parseArgs({args:argv.filter(value=>value!=='--'),allowPositionals:true}).positionals}catch{given=[]}
 if(given.length!==2)throw new TakeOutError('Use: pnpm run feedback:take-out private/penny.rer private/new-folder')
 let text;try{text=await readFile(resolve(given[0]),'utf8')}catch{throw new TakeOutError('The archive file cannot be read.')}
 const {tables,files}=takeOut(text),out=resolve(given[1]),counts={}
 try{await mkdir(out,{mode:0o700})}catch{throw new TakeOutError('Name a new folder inside one that exists. Nothing is overwritten.')}
 for(const [name,[columns,rows]] of Object.entries(tables)){await writeFile(join(out,name),csv(columns,rows),{mode:0o600,flag:'wx'});counts[name]=rows.length}
 for(const file of files){const folder=join(out,'saved-files',file.bundle);await mkdir(folder,{recursive:true,mode:0o700});await writeFile(join(folder,file.name),file.bytes,{mode:0o600,flag:'wx'})}
 return {rows:counts,savedFiles:files.length,note:'These files hold personal data and private remarks. Keep them private. Pictures and other attachments stay in the archive. An address from saved files gives no permission to email.'}
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
 try{console.log(JSON.stringify(await takeOutCommand(process.argv.slice(2)),null,2))}
 catch(error){console.error(error instanceof TakeOutError?error.message:'The archive could not be read as tables.');process.exitCode=1}
}
