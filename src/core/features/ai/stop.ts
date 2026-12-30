import type {PennyRuntime} from '@/core/app/runtime'
import {NativeError} from '../auth/native-tokens'
import {audit} from '../decisions/write-support'
import {guardedDatabase,type AuthorityGuard} from '../integrations/guarded-database'

/** Whoever pauses or stops the agents stops Penny's own AI too: learning checks, Ask Penny and AI drafts. This file alone
 * decides. 'here': Pause at /agents. 'business': the signed pause of this installation's own Business. 'detached': the
 * Business ended the link with its Stop. No Resume can come from there any more, so the owner goes on in Settings. */
export type AiStop='here'|'business'|'both'|'detached'
/** What a page is told: who stopped it, and the sentence for people. */
export interface AiStopped {by:AiStop;why:string}
const goneOn={entity:'ai',id:'own',action:'ai.continued'}

/** One SQL expression: what stops Penny's own AI now, or NULL. A policy that ran out or never came stops nothing, and neither
 * does one of another installation. After a detaching Stop its last pause no longer counts, and the owner's later word ends it. */
async function stopSql(runtime:PennyRuntime):Promise<AuthorityGuard>{
 // The minute job asks this. A read of sqlite_schema costs a row for every table, index and trigger; this one costs none.
 const env=runtime.bindings,found=await runtime.database.binding.prepare("SELECT EXISTS(SELECT 1 FROM pragma_table_info('agent_door_state')) door,EXISTS(SELECT 1 FROM pragma_table_info('bs_settings')) business").first<{door:number;business:number}>()
 const door=!!found?.door,business=!!found?.business
 return {sql:`(SELECT CASE WHEN detached AND NOT ended THEN 'detached' WHEN here AND there AND NOT detached THEN 'both' WHEN here THEN 'here' WHEN there AND NOT detached THEN 'business' END FROM (SELECT
  ${door?'EXISTS(SELECT 1 FROM agent_door_state WHERE id=1 AND local_paused<>0)':'0'} here,
  ${door?"EXISTS(SELECT 1 FROM agent_door_state WHERE id=1 AND json_extract(envelope,'$.paused')=1 AND json_extract(envelope,'$.iss')=? AND json_extract(envelope,'$.sub')=?)":'0'} there,
  ${business?'EXISTS(SELECT 1 FROM bs_settings WHERE singleton=1 AND stopped=1)':'0'} detached,
  ${business?`EXISTS(SELECT 1 FROM audit_entries WHERE entity_type='${goneOn.entity}' AND entity_id='${goneOn.id}' AND action='${goneOn.action}' AND occurred_at>=COALESCE((SELECT MAX(changed_at) FROM bs_audit WHERE action IN('detached','stopped')),''))`:'0'} ended))`,
 params:door?[env.RER_OWNER_CLAIM_ISSUER??'',env.RER_OWNER_CLAIM_INSTALLATION_ID??env.RER_INSTALLATION_ID??'']:[]}
}
export async function aiStop(runtime:PennyRuntime):Promise<AiStop|null>{
 const {sql,params}=await stopSql(runtime)
 return runtime.database.binding.prepare(`SELECT ${sql} AS stop`).bind(...params).first<AiStop>('stop')
}
const why:Record<AiStop,string>={
 here:'Agents are paused in Penny, so Penny’s own AI is paused too. It goes on when the owner resumes agents on the Agents page.',
 business:'Your Business paused its agents, so Penny’s own AI is paused too. It goes on when agents are resumed there.',
 both:'Agents are paused in Penny and in your Business, so Penny’s own AI is paused too. It goes on when agents are resumed in both.',
 detached:'Your Business stopped its link to Penny, so Penny’s own AI stopped too. The owner can let it go on in Settings, under AI models and budget.',
}
export async function aiStopped(runtime:PennyRuntime):Promise<AiStopped|null>{const by=await aiStop(runtime);return by&&{by,why:why[by]}}
export const AI_STOPPED='ai_stopped'
export async function refuseWhileStopped(runtime:PennyRuntime){const stop=await aiStop(runtime);if(stop)throw new NativeError(AI_STOPPED,409,why[stop])}

/** AI work on a database that asks the same question inside every write. What a Stop refuses halfway reads as the Stop. */
export async function whileAiRuns<T>(runtime:PennyRuntime,admitted:D1Database,work:(db:D1Database)=>Promise<T>):Promise<T>{
 await refuseWhileStopped(runtime)
 const {sql,params}=await stopSql(runtime)
 try{return await work(guardedDatabase(admitted,{sql:`${sql} IS NULL`,params}))}catch(error){
  if(error instanceof NativeError&&error.code==='integration_authority_changed')await refuseWhileStopped(runtime)
  throw error
 }
}

/** The owner's word after a Stop that ended the link. A later Stop counts again, and so does a Pause at /agents. */
export async function continueAi(runtime:PennyRuntime,db:D1Database,actor:string):Promise<AiStopped|null>{
 if(await aiStop(runtime)==='detached')await audit(db,actor,goneOn.entity,goneOn.id,goneOn.action,new Date().toISOString()).run()
 return aiStopped(runtime)
}
