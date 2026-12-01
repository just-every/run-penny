import type {Capability} from './configuration'
import {privateLearningInput} from './learning-policy'
import {settings} from './configuration'
import {NativeError} from '../auth/native-tokens'
import {recurringRevenueDollars} from '@/core/shared/money'
export interface PrivateValue {value:string;field:string;wholeAmount?:boolean}

export function privateValuePattern({value,wholeAmount}:PrivateValue,flags:string){
 const literal=value.replace(/[.*+?^${}()|[\]\\]/g,'\\$&')
 return new RegExp(wholeAmount?`(?<!\\d)(?<!\\d[.,])${literal}(?!\\d|[.,]\\d)`:literal,flags)
}
/** Stored literals also protect copies in otherwise permitted free text. */
export async function privateValues(db:D1Database,{flexibleRevenue=false}={}):Promise<PrivateValue[]>{
 const [accounts,notes]=await Promise.all([
  db.prepare('SELECT name,revenue_cents,arr_cents,mrr_cents,renewal_date,health FROM accounts LIMIT 10001').all<{
   name:string;revenue_cents:number|null;arr_cents:number|null;mrr_cents:number|null;renewal_date:string|null;health:string|null
  }>(),
  db.prepare('SELECT body FROM request_notes UNION ALL SELECT correction FROM learning_corrections LIMIT 10001').all<{body:string}>(),
 ])
 if(accounts.results.length>10000||notes.results.length>10000)throw new NativeError('ai_privacy_scope_limit',413,'AI cannot safely inspect all private context within this call. Manual work remains available.')
 const fixed=new Intl.NumberFormat('en-US',{minimumFractionDigits:2,maximumFractionDigits:2})
 const flexible=new Intl.NumberFormat('en-US',{maximumFractionDigits:2})
 const revenue=(cents:number|null)=>{
  if(cents===null)return []
  const dollars=cents/100
  const literals=[String(cents),dollars.toFixed(2),fixed.format(dollars)]
  if(flexibleRevenue)literals.push(String(dollars),flexible.format(dollars))
  return [...new Set(literals)].map(value=>({value,field:'Revenue'}))
 }
 const recurringRevenue=(cents:number|null)=>{
  if(cents===null)return []
  const dollars=recurringRevenueDollars(cents)
  const grouped=fixed.format(dollars)
  const short=dollars.replace(/0+$/,'').replace(/\.$/,'')
  const shortGrouped=flexible.format(dollars)
  const literals=[`$${dollars}`,`$${grouped}`,`$${short}`,`$${shortGrouped}`]
  if(cents!==0)literals.push(String(cents),dollars,grouped)
  if(cents!==0&&(flexibleRevenue||cents%100!==0))literals.push(short,shortGrouped)
  return [...new Set(literals)].map(value=>({value,field:'Revenue',wholeAmount:true}))
 }
 return [...accounts.results.flatMap(a=>[
  {value:a.name,field:'Account name'},{value:a.renewal_date??'',field:'Renewal date'},{value:a.health??'',field:'Account health'},
  ...revenue(a.revenue_cents),...recurringRevenue(a.arr_cents),...recurringRevenue(a.mrr_cents),
 ]),...notes.results.map(n=>({value:n.body,field:'Internal note'}))].filter(v=>v.value.length>0).sort((a,b)=>b.value.length-a.value.length)
}
/** Apply policy before serialization. This switch never grants read permission. */
export async function promptInput(db:D1Database,input:unknown,capability:Capability):Promise<unknown>{
 if((await settings(db)).include_private)return input
 const values=await privateValues(db)
 if(capability==='learning'){const policy=await privateLearningInput(db,input);input=policy.input;values.push(...policy.values)}
 return maskValues(input,values)
}
export function maskValues(input:unknown,values:PrivateValue[]):unknown{
 const hidden=/^(account([_]?Name|[_]?Id)?|commercial.*|revenue.*|recurringRevenue|(?:mrr|arr)(?:_?cents)?|opportunity.*|health|internalNote.*|privateNote.*|notes|original)$/i
 function clean(value:unknown):unknown{
  if(typeof value==='string'){for(const literal of values)value=(value as string).replace(privateValuePattern(literal,'gi'),'[private context withheld]');return value}
  if(Array.isArray(value))return value.map(clean)
  if(value&&typeof value==='object')return Object.fromEntries(Object.entries(value).filter(([key])=>!hidden.test(key)).map(([key,item])=>[key,clean(item)]))
  return value
 }
 return clean(input)
}
