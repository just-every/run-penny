import {opaqueToken} from './native-tokens'
const key='penny_requester_pending'
export function readPendingRequesterToken(): string | undefined { return sessionStorage.getItem(key) ?? undefined }
export function clearPendingRequesterToken(): void { sessionStorage.removeItem(key) }
export function pendingRequesterToken():string{
 let token=readPendingRequesterToken()
 if(!token){token=opaqueToken();sessionStorage.setItem(key,token)}
 return token
}
