import {stopAddress} from '../notifications/company-stops'
import {heldPeople} from '../notifications/stops'
import {savedAddresses} from './erasure-people'

/** Imported people who said stop, by their ID here, and what they said. Penny shows an imported
 * address nowhere, so only the saved import can tell that a stop is theirs. */
export async function stoppedImports(db:D1Database,requesters:readonly string[]):Promise<Map<string,string>>{
 if(!requesters.length||!await db.prepare("SELECT 1 AS found FROM audit_entries WHERE entity_type='mail_stop' LIMIT 1").first())return new Map()
 const saved=await savedAddresses(db,requesters),held=await heldPeople(db,[...saved.values()].flat())
 return new Map([...saved].flatMap(([id,emails])=>{
  const said=emails.flatMap(email=>held.get(stopAddress(email)??'')??[])[0]
  return said?[[id,said]]:[]
 }))
}
