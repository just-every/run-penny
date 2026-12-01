import { requesterHeaders } from '@/core/features/auth/client-mutations'
import { actionMessage } from '@/core/shared/action-message'
export async function requesterMutation<T=unknown>(path:string, method:string, body?:unknown, hostOnly=false):Promise<T|null> {
  const headers=requesterHeaders(hostOnly)
  if(!Object.keys(headers).length)throw new Error(hostOnly?'Reopen feedback from the host product to sign in.':'Verify your email before taking part.')
  const multipart=body instanceof FormData
  const response=await fetch(path,{method,headers:{...headers,...(body===undefined||multipart?{}:{'Content-Type':'application/json'})},body:multipart?body:body===undefined?undefined:JSON.stringify(body),credentials:hostOnly?'omit':'same-origin'})
  if(!response.ok)throw new Error(actionMessage(await response.json().catch(()=>null),response.status))
  return response.status===204?null:response.json() as Promise<T>
}
