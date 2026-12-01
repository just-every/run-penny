import {maskValues,privateValues} from '../privacy'
import {settings} from '../configuration'

/** Native members have no commercial grant. ROLE-001 can extend this boundary. */
export async function askPrivacy(db:D1Database,role:string){
 const includePrivate=!!(await settings(db)).include_private,commercial=role==='owner'||role==='admin'
 const values=await privateValues(db,{flexibleRevenue:true})
 const withheld=values.filter(v=>!includePrivate||!commercial&&['Revenue','Account health','Renewal date'].includes(v.field))
 return {includePrivate,commercial,clean:(text:string)=>{
  const cleaned=maskValues(text,withheld) as string
  // Free text is a field too: a commercial line cannot bypass a member's projection.
  return !commercial?cleaned.split('\n').map(line=>/\b(revenue|mrr|arr|opportunit(?:y|ies)|health)\b/i.test(line)?'[commercial context withheld]':line).join('\n'):cleaned
 }}
}
