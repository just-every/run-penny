import {workspaceClock,workspaceClockInput,saveWorkspaceClock} from '../settings/workspace-clock'
import type {PennyRuntime} from '@/core/app/runtime'
import {operatorAuth,authenticateOperator} from './operator'
import {installationIdentityInput,mailIdentity} from '../settings/mail-identity'
import {companyName} from '../settings/company-name'
import {sessionGuard} from '../integrations/keys'
import {guardedDatabase} from '../integrations/guarded-database'
/** The product completion and Base's installation fact share native authority and one transaction. */
export async function completeProductSetup(request:Request,runtime:PennyRuntime):Promise<Response>{
 const origin=runtime.configuration.appOrigin,url=new URL(request.url)
 const headers={'cache-control':'no-store','referrer-policy':'no-referrer','x-content-type-options':'nosniff','x-robots-tag':'noindex','content-security-policy':"default-src 'none'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'"}
 const failure=(error:string,status:number)=>Response.json({error},{status,headers})
 if(url.origin!==origin||(request.headers.has('host')&&request.headers.get('host')?.toLowerCase()!==url.host.toLowerCase()))return failure('invalid_host',403)
 if(request.headers.get('origin')!==origin||request.headers.get('sec-fetch-site')==='cross-site')return failure('invalid_origin',403)
 const session=await operatorAuth(runtime).getSession(request)
 if(!session)return failure('authentication_required',401)
 if(session.operator.role!=='owner')return failure('owner_required',403)
 if(!request.headers.get('content-type')?.startsWith('application/x-www-form-urlencoded'))return failure('invalid_form',400)
 const form=await request.formData()
 const [identity,clockDefaults]=await Promise.all([mailIdentity(runtime),workspaceClock(runtime)])
 const input=installationIdentityInput.safeParse({
  companyName:form.get('companyName')??identity?.companyName??await companyName(runtime),
  postalAddress:form.get('postalAddress')??(identity?.postalAddress||runtime.bindings.MAIL_PHYSICAL_ADDRESS||''),
 })
 if(!input.success)return failure('invalid_business_identity',400)
 const clock=workspaceClockInput.safeParse({
  timezone:form.get('timezone')??clockDefaults.timezone,
  quietEnabled:form.has('quietStart')||form.has('quietEnd')||form.has('quietEnabled')?form.get('quietEnabled')==='yes':clockDefaults.quietEnabled,
  quietStart:Number(form.get('quietStart')??clockDefaults.quietStart),
  quietEnd:Number(form.get('quietEnd')??clockDefaults.quietEnd),
 })
 if(!clock.success)return failure('workspace_timezone_and_quiet_hours_required',400)
 await authenticateOperator(runtime,request)
 const guard=sessionGuard(session);guard.sql+=" AND EXISTS(SELECT 1 FROM oa_operators WHERE id=? AND role='owner')";guard.params.push(session.operatorId)
 const db=guardedDatabase(runtime.database.binding,guard),now=new Date()
 await db.batch([
  saveWorkspaceClock(db,clock.data,now.toISOString(),true),
  db.prepare(`INSERT INTO penny_mail_identity(singleton,company_name,postal_address,updated_at) SELECT 1,?,?,? WHERE NOT EXISTS(SELECT 1 FROM oa_first_run WHERE singleton=1) ON CONFLICT(singleton) DO UPDATE SET company_name=excluded.company_name,postal_address=excluded.postal_address,updated_at=excluded.updated_at`).bind(input.data.companyName,input.data.postalAddress,now.toISOString()),
  db.prepare('INSERT INTO oa_first_run(singleton,completed_by,completed_at) VALUES(1,?,?) ON CONFLICT(singleton) DO NOTHING').bind(session.operatorId,now.getTime()),
 ])
 return new Response(null,{status:303,headers:{...headers,location:'/app'}})
}
