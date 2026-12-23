import {targetIdentity} from '../../../../base/modules/import-kit/src/d1/erasure-index'
import type {Row} from '../data/archive'
import {decodeCopyPlanPage,readCopyPlanPage} from './copy-plan'

/** Addresses the old service held for an imported person. Penny shows them nowhere, so
 * only the saved import knows that an address in somebody's note is this person's. */
export async function savedAddresses(db:D1Database,requester:string):Promise<string[]>{
 const {results}=await db.prepare('SELECT job_id,source_identity FROM ik_d1_plan_index WHERE target_identity=?').bind(targetIdentity('penny-feedback','users',requester)).all<{job_id:string;source_identity:string}>()
 const found=new Set<string>()
 for(const row of results){
  const entry=decodeCopyPlanPage(await readCopyPlanPage(db,row.job_id)).entries.find(item=>item.identity===row.source_identity)
  const payload=entry?.source?.payload,email=payload!==null&&typeof payload==='object'&&!Array.isArray(payload)?payload?.email:undefined
  if(typeof email==='string'&&email.includes('@'))for(const form of [email,email.toLowerCase()])found.add(form)
 }
 return [...found]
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
