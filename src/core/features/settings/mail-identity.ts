import { companyName } from './company-name'
import {z} from 'zod'
import type {PennyRuntime} from '@/core/app/runtime'
const plainName=(value:string)=>![...value].some(character=>character.charCodeAt(0)<32||character.charCodeAt(0)===127||[0x2028,0x2029].includes(character.charCodeAt(0)))
const safeName=(value:string)=>plainName(value)&&![...value].some(character=>'<>"\\'.includes(character))
const postalAddress=z.string().trim().max(2000).refine(value=>!value.includes('\0'))
export const installationIdentityInput=z.object({companyName:z.string().trim().min(1).max(160).refine(plainName),postalAddress}).strict()
const mailbox=z.email().trim().toLowerCase().max(254)
export const mailIdentityInput=installationIdentityInput.extend({senderName:z.string().trim().max(160).refine(safeName),fromAddress:mailbox,replyTo:mailbox.nullable()}).strict()
export type MailIdentityInput=z.infer<typeof mailIdentityInput>
export interface MailIdentity {companyName:string;senderName:string;fromAddress:string|null;replyTo:string|null;postalAddress:string}
export async function mailIdentity(runtime:PennyRuntime):Promise<MailIdentity|null>{
 const record = await runtime.database.binding.prepare('SELECT company_name AS companyName,sender_name AS senderName,from_address AS fromAddress,reply_to AS replyTo,postal_address AS postalAddress FROM penny_mail_identity WHERE singleton=1').first<MailIdentity>()
 if (!record) return null
 return { ...record, companyName: await companyName(runtime, record.companyName), postalAddress: record.postalAddress.trim() }
}
export function identityHeaders(identity:MailIdentity|null,from:string,company=identity?.companyName){
 const name=identity?.senderName||company,address=identity?.fromAddress??from
 const mailbox=address.match(/<([^<>]+)>$/u)?.[1]??address
 // Business names can contain punctuation that Base Mail cannot represent in a
 // mailbox display name. Keep the configured sender in that case.
 return {from:name&&safeName(name)?`${name} <${mailbox}>`:address,...(identity?.replyTo?{replyTo:identity.replyTo}:{})}
}
export async function postalAddressConfigured(runtime:PennyRuntime):Promise<boolean>{
 const address=await runtime.database.binding.prepare('SELECT postal_address FROM penny_mail_identity WHERE singleton=1').first<string>('postal_address')
 return Boolean(address?.trim())
}
/** Names the company itself: when an agent sends the update, the sender line names the agent and a person. */
export async function requesterMailFooter(runtime:PennyRuntime,identity:MailIdentity,requesterId:string,addressId:string,requestId?:string,requestSlugs:readonly string[]=[]){
 const permission=await runtime.database.binding.prepare(`SELECT p.grant_origin AS origin FROM requester_update_permissions p
 LEFT JOIN request_canonical_roots root ON root.origin_id=p.request_id WHERE p.requester_id=? AND p.requester_address_id=? AND p.revoked_at IS NULL AND p.suppressed_at IS NULL
 AND ((p.request_id IS NULL AND p.source='subscription' AND ? IS NULL AND json_array_length(?)=0) OR root.canonical_id=? OR root.canonical_id IN(SELECT id FROM requests WHERE slug IN(SELECT value FROM json_each(?))))
 ORDER BY CASE p.grant_origin WHEN 'author_subscription' THEN 0 WHEN 'vote_subscription' THEN 1 ELSE 2 END,p.granted_at LIMIT 1`)
 .bind(requesterId,addressId,requestId??null,JSON.stringify(requestSlugs),requestId??null,JSON.stringify(requestSlugs)).first<{origin:string}>()
 const reason=permission?.origin==='author_subscription'?'You posted a request and subscribed to its updates.':permission?.origin==='vote_subscription'?'You voted for a request and subscribed to its updates.':'You asked to receive these updates.'
 return `\n\n${reason}\n${identity.companyName}\n${identity.postalAddress}`
}
