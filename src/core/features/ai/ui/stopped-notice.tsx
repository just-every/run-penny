import {LoopForm} from '@/core/app/ui/loop-form'
import {textLinkClass} from '@/core/ui/app/classes'
import type {AiStopped} from '../stop'

/** Why Penny's own AI stands still, what that means on this page, and what starts it again. */
export function AiStoppedNotice({stopped,canConfigure,meanwhile,onSaved}:{stopped:AiStopped|null;canConfigure:boolean;meanwhile:string;onSaved:()=>void}){
 if(!stopped)return null
 return <div role="status" data-ai-stopped={stopped.by} className="my-5 min-w-0 space-y-3 rounded-xl border border-penny-copper bg-penny-paper p-4 text-base leading-7 text-penny-ink">
  <p><strong>Penny’s own AI stands still.</strong> {stopped.why}</p><p>{meanwhile}</p>
  {!canConfigure?null:stopped.by==='detached'?<LoopForm frame="hidden" title="Let Penny’s AI go on" action="/api/operator/ai/continue" submit="Let Penny’s AI go on" transform={()=>({})} onSaved={onSaved}>{null}</LoopForm>
   :stopped.by==='business'?null:<p><a href="/agents" className={`${textLinkClass} inline-flex min-h-11 items-center`}>Open Agents</a></p>}
 </div>
}
