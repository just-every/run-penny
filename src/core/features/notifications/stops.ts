import type {PennyRuntime} from '@/core/app/runtime'
import {createUlid} from '@/core/shared/ulid'
import {digest} from '../auth/native-tokens'
import {mailTransport} from '../auth/mail'
import {isReturnLinkEmail,returnLinkDomain} from '../auth/return-link-address'
import {joinedAt} from '../requests/joined-records'
import {RELAY_STOPS,STOPS_AT_ONCE,readStops,relayStops,stopAddress,stopTime,type Stop} from './company-stops'

/** Who told Penny, or another tool of the company, not to write to them.
 * Each stop is one permanent audit entry, so every address counts, also one Penny
 * never saw, and backup, restore and erasure already know it. A person Penny
 * knows is muted as well, which every preview and the final admission respect.
 * The entry ID carries a one-way mark of the address: erasure clears the address
 * and the mark still holds the person's letters. */
const ways={
 link:'Penny, the stop link in a message',
 preferences:'Penny, all email turned off in Your feedback',
 provider:'Penny, unsubscribed through the mail provider',
 complaint:'Penny, a message reported as spam',
 muted:'Penny, all email turned off',
}
export type StopWay=keyof typeof ways
const relayPlace='The company’s mail relay'
interface Details {email:string;way?:StopWay;saidTo?:string}
const place=({way,saidTo}:Details)=>way?ways[way]:saidTo!
export const stopKey=async(email:string)=>'mail-stop:'+await digest('penny.mail-stop:'+email)
/** The same mark, kept in the erasure journal for every erased address, also of a person who never said stop: a stop
 * another tool brings later is counted and holds, and does not write the address back. */
export async function erasedAddresses(db:D1Database,epoch:number,emails:readonly string[]):Promise<D1PreparedStatement[]>{
 const marks=await Promise.all([...new Set(emails)].map(async email=>(await stopKey(email)).slice('mail-stop:'.length)))
 return marks.map(mark=>db.prepare("INSERT OR IGNORE INTO data_tombstones(epoch,table_name,key_hash) VALUES(?,'audit_entries',?)").bind(epoch,mark))
}

// A yes is the person's own: all email turned on again, an email choice on a
// request, the update subscription or the weekly summary. Permission that came
// automatically with a vote or a post is not one. For an address that came with a
// joined record only a yes given with it before that day counts: nobody proved that
// whoever says yes later is the one who said stop there.
const yes=(joined:'person.joined'|'NULL')=>`(SELECT MAX(strftime('%Y-%m-%dT%H:%M:%fZ',given_at)) FROM (
 SELECT updated_at AS given_at FROM requester_notification_preferences WHERE requester_id=person.requester AND muted_at IS NULL AND (${joined} IS NULL OR updated_at<=${joined})
 UNION ALL SELECT granted_at FROM requester_update_permissions WHERE requester_id=person.requester AND grant_origin='explicit' AND revoked_at IS NULL AND suppressed_at IS NULL AND (${joined} IS NULL OR requester_address_id=person.address)
 UNION ALL SELECT granted_at FROM penny_weekly_choices WHERE requester_id=person.requester AND subscribed=1 AND revoked_at IS NULL AND (${joined} IS NULL OR address_id=person.address)))`
// The person an address belongs to: whoever has it here, or who an imported person with it was joined into.
const joinedStop="FROM audit_entries WHERE entity_type='requester_joined_stop' AND entity_id=given.key"
const known=`given AS (SELECT json_extract(value,'$.email') AS email,json_extract(value,'$.key') AS key,json_extract(value,'$.at') AS at,json_extract(value,'$.details') AS details,json_extract(value,'$.today') AS today FROM json_each(?1)),
person AS (SELECT given.*,a.id AS address,
 COALESCE(a.requester_id,(SELECT json_extract(details_json,'$.requesterId') ${joinedStop} AND details_json IS NOT NULL ORDER BY occurred_at DESC LIMIT 1)) AS requester,
 CASE WHEN a.id IS NULL THEN (SELECT MIN(occurred_at) ${joinedStop}) ELSE ${joinedAt('a.id')} END AS joined
 FROM given LEFT JOIN requester_addresses a ON a.email=given.email),
known AS (SELECT person.*,COALESCE(strftime('%Y-%m-%dT%H:%M:%fZ',p.muted_at),p.muted_at) AS muted,${yes('person.joined')} AS yes,${yes('NULL')} AS person_yes,
 (SELECT MAX(occurred_at) FROM audit_entries WHERE id>person.key||':' AND id<person.key||';') AS stopped,
 (person.address IS NULL AND EXISTS(SELECT 1 FROM data_tombstones WHERE table_name='audit_entries' AND key_hash=substr(person.key,11))) AS erased
 FROM person LEFT JOIN requester_notification_preferences p ON p.requester_id=person.requester)`
const stands="(muted IS NOT NULL OR stopped>=COALESCE(yes,''))"
// Today without a time is counted up to now, so the same row given again has a later time but says nothing new.
const repeated=`(today IS 1 AND EXISTS(SELECT 1 FROM audit_entries WHERE id=known.key||':'||stopped AND substr(occurred_at,1,10)=substr(at,1,10) AND details_json IS CASE WHEN erased THEN NULL ELSE details END))`
/** Said again on a later day counts again: another tool may have had a yes in between. */
const later=`(at>COALESCE(stopped,muted,'') AND NOT ${repeated})`
const verdict=`CASE WHEN ${stands} THEN CASE WHEN ${later} THEN 'taken' ELSE 'already' END WHEN yes>at THEN 'newer_yes' ELSE 'taken' END`

interface Said {email:string;at:string;details:Details;today?:boolean}
const spoken=async(rows:Said[])=>JSON.stringify(await Promise.all(rows.map(async row=>({...row,key:await stopKey(row.email),details:JSON.stringify(row.details)}))))
/** Every time a stop was said is one entry, which keeps its day and words. An erased address is not written back. */
function record(db:D1Database,json:string,action:'heard'|'taken'|'learned',now:string,actor?:string,which=`${verdict}='taken'`){
 return db.prepare(`WITH ${known} INSERT INTO audit_entries(id,actor_type,actor_id,action,entity_type,entity_id,occurred_at,details_json,created_at,updated_at)
  SELECT key||':'||at,?2,?3,?4,'mail_stop',key,at,CASE WHEN erased THEN NULL ELSE details END,?5,?5 FROM known WHERE ${which} ON CONFLICT(id) DO NOTHING`)
  .bind(json,actor?'operator':'system',actor??'notifications.stops','mail.stop_'+action,now)
}
/** Mute the people Penny knows whose stop stands, since they last said it. Only their own hand unmutes them. */
function mute(db:D1Database,json:string,now:string){
 return db.prepare(`WITH ${known} INSERT INTO requester_notification_preferences(requester_id,muted_at,created_at,updated_at)
  SELECT requester,MAX(stopped),?2,?2 FROM known WHERE requester IS NOT NULL AND (stopped>muted OR muted IS NULL AND stopped>=COALESCE(person_yes,'')) GROUP BY requester
  ON CONFLICT(requester_id) DO UPDATE SET muted_at=excluded.muted_at,updated_at=excluded.updated_at`).bind(json,now)
}
/** Two records become one person: a stop that holds either now holds the person, whatever the other said yes to. An
 * address only a saved import holds has no row here, so its mark names the person from now on. Run it before anything moves. */
export async function joinStops(db:D1Database,{emails,saved,stays,operatorId,now}:{emails:readonly string[];saved:readonly string[];stays:string;operatorId:string;now:string}):Promise<D1PreparedStatement[]>{
 const said=(rows:readonly string[])=>spoken([...new Set(rows.flatMap(email=>stopAddress(email)??[]))].map(email=>({email,at:now,details:{email}})))
 return [
  db.prepare(`WITH ${known} INSERT INTO requester_notification_preferences(requester_id,muted_at,created_at,updated_at)
   SELECT ?2,MAX(COALESCE(muted,stopped)),?3,?3 FROM known WHERE ${stands} HAVING COUNT(*)>0
   ON CONFLICT(requester_id) DO UPDATE SET muted_at=COALESCE(muted_at,excluded.muted_at),updated_at=excluded.updated_at`).bind(await said([...emails,...saved]),stays,now),
  db.prepare(`WITH ${known} INSERT INTO audit_entries(id,actor_type,actor_id,action,entity_type,entity_id,occurred_at,details_json,created_at,updated_at)
   SELECT lower(hex(randomblob(16))),'operator',?2,'requester.stop_joined','requester_joined_stop',key,?3,json_object('requesterId',?4),?3,?3 FROM known`).bind(await said(saved),operatorId,now,stays),
 ]
}

/** The entry for a stop said to Penny itself. Run it before the mute it belongs to, in the same batch, so that the mute
 * does not count as an earlier stop. */
export async function heardStop(db:D1Database,email:string,way:StopWay,at:string,now=at):Promise<D1PreparedStatement>{
 const address=isReturnLinkEmail(email)?null:stopAddress(email)
 return record(db,await spoken(address?[{email:address,at,details:{email:address,way}}]:[]),'heard',now,undefined,later)
}
export async function takeStops(db:D1Database,actor:string,rows:readonly unknown[],now=Date.now()){
 const {stops,unreadable}=readStops(rows,now),at=new Date(now).toISOString(),timed=rows.some(row=>(row as {at?:unknown}|null)?.at===at)
 const json=await spoken(stops.map(stop=>({email:stop.email,at:stop.at,details:{email:stop.email,saidTo:stop.said_to},today:stop.at===at&&!timed})))
 const [answers]=stops.length?await db.batch<{email:string;verdict:string;yes:string}>([
  db.prepare(`WITH ${known} SELECT email,yes,${verdict} AS verdict FROM known`).bind(json),
  record(db,json,'taken',at,actor),mute(db,json,at),
 ]):[{results:[]}]
 const count=(name:string)=>answers.results.filter(row=>row.verdict===name).length
 return {given:new Map(stops.map(stop=>[stop.email,stop.at])),answer:{taken:count('taken'),already:count('already'),
  newer_yes:answers.results.filter(row=>row.verdict==='newer_yes').map(row=>({email:row.email,yes_at:row.yes})),unreadable}}
}

interface Entry {row:number;id:string;at:string;action:string;details:string|null}
/** Stops in the order Penny recorded them. The mark names the last entry read,
 * by its place and its one-way mark. After a restore an old mark starts over. */
async function entries(db:D1Database,since:string){
 const [,row,hash,age]=/^(\d{1,15})\.([0-9a-f]{12})\.([\w-]{1,12})$/.exec(since)??[]
 const restored=await db.prepare("SELECT substr(id,-8) AS age FROM audit_entries WHERE entity_type='data_operation' AND action='data.restored' ORDER BY rowid DESC LIMIT 1").first<string>('age')??'0'
 const after=age===restored&&await db.prepare("SELECT 1 AS found FROM audit_entries WHERE rowid=? AND entity_type='mail_stop' AND substr(id,11,12)=?").bind(Number(row),hash).first('found')?Number(row):0
 const found=(await db.prepare("SELECT rowid AS row,id,occurred_at AS at,action,details_json AS details FROM audit_entries WHERE entity_type='mail_stop' AND +rowid>? ORDER BY +rowid LIMIT ?").bind(after,STOPS_AT_ONCE+1).all<Entry>()).results
 const page=found.slice(0,STOPS_AT_ONCE),last=page.at(-1)
 return {page,more:found.length>page.length,mark:last?`${last.row}.${last.id.slice(10,22)}.${restored}`:after?since:'0'}
}
/** `given` are the stops the caller already has: only a later one by the same person is news to it. */
export async function listStops(db:D1Database,since='',given:ReadonlyMap<string,string>=new Map()){
 const {page,more,mark}=await entries(db,since),stops:Stop[]=[]
 let unknown=0
 for(const {at,details} of page){
  if(!details){unknown++;continue}
  const said=JSON.parse(details) as Details
  if(at>(given.get(said.email)??''))stops.push({email:said.email,at,said_to:place(said)})
 }
 return {stops,mark,more,address_unknown:unknown}
}

/** The company's mail relay, when this installation sends through it. */
export function companyRelay(runtime:PennyRuntime){
 const {mailProvider,mailRelayUrl,mailApiKey}=runtime.configuration
 return mailTransport(runtime)==='rer'?relayStops({MAIL_PROVIDER:mailProvider,MAIL_RELAY_URL:mailRelayUrl,MAIL_API_KEY:mailApiKey}):undefined
}
/** Every minute: tell the relay what it has not heard, in order. The told mark moves only after its answer. */
export async function carryStops(runtime:PennyRuntime,scheduledTime:number){
 const db=runtime.database.binding,now=new Date().toISOString()
 if(await db.prepare('SELECT phase FROM data_state WHERE singleton=1').first('phase')!=='idle')return
 if(new Date(scheduledTime).getUTCMinutes()%10===0)await recordMuted(db,now)
 const relay=companyRelay(runtime)
 if(!relay)return
 const list=(await digest(`${runtime.configuration.mailRelayUrl}\n${runtime.configuration.mailApiKey}`)).slice(0,32)
 let mark=await db.prepare("SELECT json_extract(details_json,'$.mark') AS mark FROM audit_entries WHERE entity_type='mail_stop_told' AND entity_id=? ORDER BY rowid DESC LIMIT 1").bind(list).first<string>('mark')??''
 for(let pages=0;pages<10;pages++){
  const next=await entries(db,mark)
  if(next.mark===mark||!next.page.length)return
  // What the relay itself said is not told back.
  const stops=next.page.flatMap(({at,action,details})=>details&&action!=='mail.stop_learned'?[{email:(JSON.parse(details) as Details).email,at}]:[])
  if(stops.length&&'problem' in await relay.tell(stops))return
  await db.prepare("INSERT INTO audit_entries(id,actor_type,actor_id,action,entity_type,entity_id,occurred_at,details_json,created_at,updated_at) VALUES(?,'system','notifications.stops','mail.stops_told','mail_stop_told',?,?,?,?,?)")
   .bind(createUlid(),list,now,JSON.stringify({mark:next.mark,count:stops.length}),now,now).run()
  mark=next.mark
  if(!next.more)return
 }
}
/** People muted before stops were recorded, or by a merge of two identities, and every other address of somebody who said stop, each time they say it. */
async function recordMuted(db:D1Database,now:string){
 const rows=(await db.prepare(`SELECT a.email,strftime('%Y-%m-%dT%H:%M:%fZ',p.muted_at) AS at FROM requester_notification_preferences p JOIN requester_addresses a ON a.requester_id=p.requester_id
  LEFT JOIN (SELECT json_extract(details_json,'$.email') AS email,MAX(occurred_at) AS stopped FROM audit_entries WHERE entity_type='mail_stop' AND details_json IS NOT NULL GROUP BY 1) said ON said.email=a.email
  WHERE p.muted_at IS NOT NULL AND a.email NOT LIKE '%@${returnLinkDomain}' AND (said.stopped IS NULL OR said.stopped<strftime('%Y-%m-%dT%H:%M:%fZ',p.muted_at))
  ORDER BY p.muted_at,a.id LIMIT ${STOPS_AT_ONCE}`).all<{email:string;at:string|null}>()).results
 const said=rows.flatMap(row=>{const email=stopAddress(row.email);return email?[{email,at:row.at??now,details:{email,way:'muted' as const}}]:[]})
 if(said.length)await record(db,await spoken(said),'heard',now,undefined,"at>COALESCE(stopped,'')").run()
}

/** Reason codes of a held letter. `stopWords` says when and where. */
export const heldReasons=['recipient_said_stop','relay_stop_after_yes','relay_stop_unreadable'] as const
type Held=typeof heldReasons[number]
async function learned(db:D1Database,email:string,said:string|null):Promise<Held>{
 const now=new Date(),probe=await spoken([{email,at:now.toISOString(),details:{email}}])
 const person=await db.prepare(`WITH ${known} SELECT person_yes AS yes FROM known`).bind(probe).first<{yes:string|null}>()
 // Without a day nobody can tell whether the person's yes came later. It stays, and so does the relay's refusal.
 if(!said&&person?.yes)return 'relay_stop_after_yes'
 const at=stopTime(said,now.getTime())??now.toISOString(),json=await spoken([{email,at,details:{email,saidTo:relayPlace}}])
 const [answer]=await db.batch<{verdict:string}>([
  db.prepare(`WITH ${known} SELECT ${verdict} AS verdict FROM known`).bind(json),
  record(db,json,'learned',now.toISOString(),undefined,`${verdict}!='already'`),mute(db,json,now.toISOString()),
 ])
 return answer.results[0].verdict==='newer_yes'?'relay_stop_after_yes':'recipient_said_stop'
}
// After one unanswered question a run stops asking: the relay still refuses the letter itself.
const silent=new WeakSet<PennyRuntime>()
/** Asked right before every letter. A reason means it must not leave. */
export async function heldLetter(runtime:PennyRuntime,email:string):Promise<Held|null>{
 const db=runtime.database.binding,address=stopAddress(email)
 if(!address)return null
 const now=new Date().toISOString(),json=await spoken([{email:address,at:now,details:{email:address}}])
 const own=await db.prepare(`WITH ${known} SELECT muted,${stands} AS held FROM known`).bind(json).first<{muted:string|null;held:number|null}>()
 if(own?.held){
  if(!own.muted)await mute(db,json,now).run()
  return 'recipient_said_stop'
 }
 const relay=silent.has(runtime)?undefined:companyRelay(runtime)
 if(!relay)return null
 const answer=await relay.ask([address])
 if('problem' in answer){silent.add(runtime);return null}
 if(answer.stopped.has(address))return learned(db,address,answer.stopped.get(address)??null)
 return answer.unreadable?'relay_stop_unreadable':null
}
/** The relay's own refusal of a sent letter counts as a stop too. */
export async function refusedLetter(runtime:PennyRuntime,email:string,result:{status:string;code?:string|null}):Promise<Held|null>{
 const address=stopAddress(email)
 if(!address||result.status!=='rejected'||!RELAY_STOPS.includes(result.code??''))return null
 const answer=await companyRelay(runtime)?.ask([address])
 return learned(runtime.database.binding,address,answer&&'stopped' in answer?answer.stopped.get(address)??null:null)
}

interface Spoken {at:string;held:boolean;said:string}
/** What each of these people said and when: the stop that holds their letters, or one the relay keeps although they said yes to Penny later. */
async function saidBy(db:D1Database,emails:readonly string[]):Promise<Map<string,Spoken>>{
 const addresses=[...new Set(emails.flatMap(email=>stopAddress(email)??[]))]
 if(!addresses.length)return new Map()
 const {results}=await db.prepare(`WITH ${known} SELECT known.email,muted,${stands} AS held,stopped,s.action,s.details_json AS said FROM known LEFT JOIN audit_entries s ON s.id=key||':'||stopped
  WHERE ${stands} OR s.action='mail.stop_learned'`).bind(await spoken(addresses.map(email=>({email,at:'',details:{email}})))).all<{email:string;muted:string|null;held:number|null;stopped:string|null;action:string|null;said:string|null}>()
 return new Map(results.map(row=>{
  const at=row.stopped??row.muted!,where=row.said?place(JSON.parse(row.said) as Details):row.stopped?'an earlier stop':ways.muted
  return [row.email,{at,held:Boolean(row.held),said:`They said stop on ${at.slice(0,10)} (${where}).`}]
 }))
}
/** Whose letters a stop holds among these addresses, and what they said. */
export async function heldPeople(db:D1Database,emails:readonly string[]):Promise<Map<string,string>>{
 return new Map([...await saidBy(db,emails)].flatMap(([email,{held,said}])=>held?[[email,said]]:[]))
}
const byStop=new Set<unknown>([...heldReasons,'recipient_muted','all_email_muted'])
/** Say on each delivery that a stop held back when and where it was said. The address itself stays private. */
export async function explainStops<T extends {email?:unknown;reason?:unknown;failureReason?:unknown}>(db:D1Database,rows:T[]):Promise<(Omit<T,'email'>&{stopped?:string})[]>{
 const address=({email,reason,failureReason}:T)=>byStop.has(reason??failureReason)?stopAddress(email):null
 const people=await saidBy(db,rows.flatMap(row=>address(row)??[]))
 return rows.map(row=>{
  const {email:_email,...shown}=row,person=people.get(address(row)??'')
  if((row.reason??row.failureReason)==='relay_stop_unreadable')return {...shown,stopped:`${relayPlace} named a stop in a form Penny cannot read, so it may be theirs. Nothing was sent.`}
  if(person)return {...shown,stopped:`${person.said}${person.held?'':' Their later yes to Penny stays, but the relay cannot lift a stop and refuses the letter.'} Nothing was sent.`}
  return heldReasons.some(held=>held===(row.reason??row.failureReason))?{...shown,stopped:`They said stop to the company (${relayPlace}, which names no day). Nothing was sent.`}:shown
 })
}
/** A support conversation is answered when the person wrote after their stop. An update on an older one is a letter. */
export async function heldAnswer(db:D1Database,emails:readonly string[],askedAt:string):Promise<string|null>{
 const asked=Date.parse(askedAt)
 return [...(await saidBy(db,emails)).values()].find(person=>person.held&&!(asked>Date.parse(person.at)))?.said??null
}
