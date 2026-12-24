import manifest from '../../../seed.json'
import {isDeclaredSessionlessPath,isPublicAssetPath} from './public-paths'
import {ownerMailProofPath} from './mail-proof-path'
import type {AppBindings} from '@/core/shared/bindings'
import {digest} from '@/core/features/auth/native-tokens'
import {partLimitMs,within} from '@/core/features/health/limit'
import {healthUnavailable,notChecked} from '@/core/features/health/report'

// One shared bucket prevents path, query and method aliases from multiplying the
// allowance. Existing identity, mail and mutation limits remain independent.
export const publicRatePolicy={scope:'public_entry',allowance:manifest.limits.publicReadRequestsPerMinutePerIp,windowMs:60_000,maxClients:10_000} as const
export const publicWriteRatePolicy={...publicRatePolicy,scope:'public_entry_write',allowance:manifest.limits.publicWriteRequestsPerMinutePerIp} as const
// A browser revalidates every asset of a document on each load; charging those
// to page reads would refuse a few fresh tabs. Assets keep their own bound.
export const publicAssetRatePolicy={...publicRatePolicy,scope:'public_entry_asset',allowance:manifest.limits.publicAssetRequestsPerMinutePerIp} as const
// Every public document fetches its branding and frame policy once; charging
// them to page reads would make 120 reads 40 page views. They keep their own bound.
export const publicChromePaths=new Set(['/api/public/branding','/api/public/identity/host/frames'])
export const publicChromeRatePolicy={...publicRatePolicy,scope:'public_entry_chrome',allowance:manifest.limits.publicChromeRequestsPerMinutePerIp} as const
const mailEventRatePolicy={...publicRatePolicy,scope:'public_entry_mail',allowance:manifest.limits.mailEventsPerMinutePerIp} as const
const authRatePolicy={...publicRatePolicy,scope:'public_entry_auth',allowance:manifest.limits.identityActionsPerMinutePerIp} as const
const admitted=new WeakSet<Request>()

// Subjects beyond maxClients share one bucket instead of being refused, so a
// full table slows new visitors rather than locking them out for the minute.
const overflowSubject='overflow',overflowFactor=100

function clientAddress(request:Request):string {
 // Cloudflare overwrites this header at the ingress. Never trust X-Forwarded-For.
 const value=request.headers.get('CF-Connecting-IP')??''
 if (/^(?:\d{1,3}\.){3}\d{1,3}$/.test(value)&&value.split('.').every(part=>Number(part)<=255))return value.split('.').map(Number).join('.')
 if(value.includes(':')&&!/[\s%\[\]]/.test(value)){
  try{return ipv6Subject(new URL('http://['+value+']/').hostname.slice(1,-1))}catch{/* Missing/invalid ingress identity shares a fail-closed bucket. */}
 }
 return 'unattributed'
}

/** One IPv6 subscriber usually holds a whole /64, so it is one subject. */
function ipv6Subject(address:string):string {
 const [head,tail='']=address.split('::'),left=head?head.split(':'):[],right=tail?tail.split(':'):[]
 const groups=[...left,...Array(8-left.length-right.length).fill('0'),...right].map(group=>parseInt(group,16))
 // URL serializes IPv4-mapped addresses as ::ffff:hhhh:hhhh; they are IPv4 clients.
 if(groups.slice(0,5).every(group=>group===0)&&groups[5]===0xffff)return [groups[6]>>8,groups[6]&255,groups[7]>>8,groups[7]&255].join('.')
 return groups.slice(0,4).map(group=>group.toString(16)).join(':')+'::/64'
}

/** Entry admission precedes all asset lookup, document rendering and handlers,
 * including generated POST functions. A Request-local receipt prevents charging
 * again when the Worker delegates to Hono; no caller-controlled bypass header. */
export async function admitPublicRequest(request:Request,bindings:AppBindings):Promise<Response|null>{
 if(admitted.has(request))return null
 const path=new URL(request.url).pathname
 if(!isDeclaredSessionlessPath(path)&&!isPublicAssetPath(path)&&!path.startsWith('/api/public/')&&!path.startsWith('/auth/')&&!path.startsWith('/.well-known/'))return null
 const read=['GET','HEAD','OPTIONS'].includes(request.method)||path.startsWith('/_serverFn/')
 const policy=path===ownerMailProofPath?authRatePolicy:read?isPublicAssetPath(path)?publicAssetRatePolicy:publicChromePaths.has(path)?publicChromeRatePolicy:publicRatePolicy:path==='/api/public/mail/events'?mailEventRatePolicy:publicWriteRatePolicy
 const {scope,allowance,windowMs,maxClients}=policy,now=new Date().toISOString()
 try{
  const db=bindings.DB,subject=await digest(clientAddress(request)),overflow=await digest(overflowSubject),expires=new Date(Date.now()+windowMs).toISOString()
  const charge=`ON CONFLICT(scope,subject_hash) DO UPDATE SET
       count=CASE WHEN expires_at<=? THEN 1 ELSE min(count+1,?) END,
       expires_at=CASE WHEN expires_at<=? THEN excluded.expires_at ELSE expires_at END
     RETURNING count,expires_at`
  const work=db.batch([
   db.prepare('DELETE FROM penny_public_admission WHERE scope=? AND subject_hash IN (SELECT subject_hash FROM penny_public_admission WHERE scope=? AND expires_at<=? LIMIT 128)').bind(scope,scope,now),
   db.prepare(`INSERT INTO penny_public_admission(scope,subject_hash,count,expires_at)
     SELECT ?,?,1,? WHERE EXISTS(SELECT 1 FROM penny_public_admission WHERE scope=? AND subject_hash=?)
       OR (SELECT count(*) FROM (SELECT 1 FROM penny_public_admission WHERE scope=? LIMIT ?))<?
     ${charge}`).bind(scope,subject,expires,scope,subject,scope,maxClients,maxClients,now,allowance+1,now),
   db.prepare(`INSERT INTO penny_public_admission(scope,subject_hash,count,expires_at)
     SELECT ?,?,1,? WHERE NOT EXISTS(SELECT 1 FROM penny_public_admission WHERE scope=? AND subject_hash=?)
     ${charge}`).bind(scope,overflow,expires,scope,subject,now,allowance*overflowFactor+1,now),
  ])
  const results=await(path==='/health'?within(partLimitMs,work):work)
  const own=results[1]?.results[0] as {count:number;expires_at:string}|undefined
  const shared=results[2]?.results[0] as {count:number;expires_at:string}|undefined
  const row=own??shared,limit=own?allowance:allowance*overflowFactor
  if(!row||row.count>limit)return Response.json({error:'rate_limited'},{status:429,headers:{'Cache-Control':'no-store','Retry-After':String(row?Math.max(1,Math.ceil((Date.parse(row.expires_at)-Date.now())/1000)):Math.ceil(windowMs/1000))}})
  admitted.add(request)
  return null
 }catch{
  // This door reads and writes only the database. Without it nothing limits callers, so /health asks no other part.
  if(path==='/health')return healthUnavailable(bindings,{...notChecked,database:'unavailable',...(bindings.DB?{}:{settings:'unavailable'})})
  return Response.json({error:'public_admission_unavailable'},{status:503,headers:{'Cache-Control':'no-store'}})
 }
}
