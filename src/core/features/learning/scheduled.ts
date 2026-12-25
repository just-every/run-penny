import {NativeError} from '../auth/native-tokens'
import type {PennyRuntime} from '@/core/app/runtime'
import {runInvestigation} from './run'
import {systemLearningAudit} from './audit'
import {AI_STOPPED,aiStop} from '../ai/stop'
/** Scheduled minute events refresh bounded, explicitly selected source targets.
 * Durable event keys and unique running claims admit at most one acquisition.
 * Errors remain per-investigation receipts; another valid grant keeps moving.
 * While Penny's own AI is stopped nothing starts and nothing is decided: each keeps its state and its due time. */
export async function drainLearning(runtime:PennyRuntime,scheduledTime:number){
 if(await aiStop(runtime))return
 const rows=(await runtime.database.binding.prepare("SELECT id,next_run_at,version FROM learning_investigations WHERE state='active' AND next_run_at<=? ORDER BY next_run_at,id LIMIT 10").bind(new Date(scheduledTime).toISOString()).all<{id:string;next_run_at:string;version:number}>()).results
 const db=runtime.database.binding
 for(const row of rows){try{
  // At the next scheduled window a surviving claim is interrupted, not a
  // license to retry a possibly paid call. Keep both budget reservations.
  const unresolved=await db.prepare("SELECT 1 FROM learning_runs WHERE investigation_id=? AND state IN('running','uncertain') LIMIT 1").bind(row.id).first()
  if(unresolved){
   await db.prepare("UPDATE learning_runs SET state='uncertain',reason=COALESCE(reason,'learning_interrupted') WHERE investigation_id=? AND state='running'").bind(row.id).run()
   throw new NativeError('learning_run_uncertain',409)
  }
  await runInvestigation(runtime,row.id,`scheduled:${row.version}:${row.next_run_at}`,{db,actor:{system:'learning.scheduler'}})
 }catch(error){
  if(error instanceof NativeError&&error.code===AI_STOPPED||await aiStop(runtime))return
  const reason=error instanceof NativeError?error.code:'learning_unavailable';await db.batch([db.prepare("UPDATE learning_investigations SET last_reason=?,state='paused' WHERE id=? AND version=?").bind(reason,row.id,row.version),systemLearningAudit(db,'learning.scheduler','learning_investigation',row.id,'learning.schedule_paused',{reason},true)])}}
}
