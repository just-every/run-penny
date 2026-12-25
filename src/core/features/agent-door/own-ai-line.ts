import type {PennyRuntime} from '../../app/runtime'
import {aiStopped} from '../ai/stop'

const what='learning checks, Ask Penny and AI drafts',rest='Reminders, scheduled releases and mail that people set up go on.'
/** Base's page speaks of agents only. Under their state, this says what it means for Penny's own AI, where there is one. */
export async function withOwnAiLine(runtime:PennyRuntime,page:Response):Promise<Response>{
 if(!runtime.bindings.PENNY_AI||!runtime.bindings.PENNY_LEARNING_EGRESS||!page.ok||!page.headers.get('content-type')?.startsWith('text/html'))return page
 const stopped=await aiStopped(runtime)
 const line=!stopped?`Pause also stops Penny’s own AI: ${what}. ${rest}`
  :stopped.by==='detached'?`${stopped.why} <a href="/app/settings#ai-models">Open Settings</a>`
  :`Penny’s own AI stands still too: ${what}. A learning check that is due is done once when agents go on. ${rest}`
 const headers=new Headers(page.headers);headers.delete('content-length')
 return new Response((await page.text()).replace(/<p data-agents-state>[^<]*<\/p>/,state=>`${state}<p data-own-ai>${line}</p>`),{status:page.status,headers})
}
