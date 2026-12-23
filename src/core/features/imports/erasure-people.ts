import {sha256,targetIdentity} from '../../../../base/modules/import-kit/src/provenance/identity'
import type {ImportPlan} from '../../../../base/modules/import-kit/src/types'
import type {Row} from '../data/archive'
import {decodeCopyPlanPage,readCopyPlanPage} from './copy-plan'

/** Addresses the old service held for imported people, by their ID here. Penny shows them nowhere,
 * so only the saved import knows that an address in somebody's note is one person's. The addresses
 * of records that were joined into theirs count as their own. */
export async function savedAddresses(db:D1Database,requesters:readonly string[]):Promise<Map<string,string[]>>{
 const {results:records}=await db.prepare(`WITH RECURSIVE one(person,id) AS (SELECT value,value FROM json_each(?) UNION SELECT one.person,m.source_requester_id FROM one JOIN requester_identity_merges m ON m.target_requester_id=one.id) SELECT person,id FROM one`).bind(JSON.stringify(requesters)).all<{person:string;id:string}>()
 // The plan index keeps each target under the hash of its identity.
 const people=new Map<string,string[]>()
 for(const {person,id} of records){const key=sha256(targetIdentity('penny-feedback','users',id));people.set(key,[...(people.get(key)??[]),person])}
 const {results}=await db.prepare('SELECT job_id,source_identity,target_identity FROM ik_d1_plan_index WHERE target_identity IN (SELECT value FROM json_each(?)) ORDER BY job_id').bind(JSON.stringify([...people.keys()])).all<{job_id:string;source_identity:string;target_identity:string}>()
 const found=new Map<string,Set<string>>()
 let page:{id:string;entries:Map<string,ImportPlan['entries'][number]>}|undefined
 for(const row of results){
  if(page?.id!==row.job_id)page={id:row.job_id,entries:new Map(decodeCopyPlanPage(await readCopyPlanPage(db,row.job_id)).entries.map(item=>[item.identity,item]))}
  const payload=page.entries.get(row.source_identity)?.source?.payload,email=payload!==null&&typeof payload==='object'&&!Array.isArray(payload)?payload?.email:undefined
  if(typeof email!=='string'||!email.includes('@'))continue
  for(const person of people.get(row.target_identity)!)found.set(person,new Set([...(found.get(person)??[]),email,email.toLowerCase()]))
 }
 return new Map([...found].map(([person,forms])=>[person,[...forms]]))
}
/** Other people here under exactly the same name, by their ID here and in the old service.
 * A name both carry says nothing about whose record it stands on. */
export async function namesakes(db:D1Database,requester:string):Promise<{people:string[];ids:string[]}>{
 const {results}=await db.prepare(`SELECT other.id,source.source_id AS source FROM requesters person JOIN requesters other ON other.display_name=person.display_name AND other.id<>person.id
  LEFT JOIN feedback_import_records source ON source.target_kind='users' AND source.target_id=other.id WHERE person.id=? ORDER BY other.id,source.source_id LIMIT 501`).bind(requester).all<{id:string;source:string|null}>()
 // A name this common is a placeholder and tells nobody apart: keep the hold.
 if(results.length>500)return {people:[],ids:[]}
 return {people:[...new Set(results.map(row=>row.id))],ids:[...new Set(results.flatMap(row=>row.source===null?[row.id]:[row.id,row.source]))]}
}
/** An imported company that carries the person's own name, as a sole trader's does. The account
 * stays and the owner chooses its name; the saved record of it goes with the person. */
export async function companyRecords(db:D1Database,accountKeys:string[]):Promise<Row[]>{
 if(!accountKeys.length)return []
 return (await db.prepare("SELECT * FROM feedback_import_records WHERE target_kind='companies' AND target_id IN (SELECT json_extract(value,'$[0]') FROM json_each(?)) ORDER BY target_id").bind(JSON.stringify(accountKeys.map(key=>JSON.parse(key) as unknown))).all<Row>()).results
}
