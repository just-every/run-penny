import { applyD1Migrations,type D1Migration } from 'cloudflare:test'
import { env } from 'cloudflare:workers'
import { expect,inject,it } from 'vitest'
it('[BASE-OPS-002 DATA-001 REL-014 AI-010 AI-008] populated previous-head data and originals survive Discord, Help Scout, browser capture, agent and survey upgrades and repeat',async()=>{
 const {reset}=await import('cloudflare:test');await reset()
 const {populatePreviousPennySample}=await import('./previous-sample-fixture')
 const sample=(await import('../../sample-data/penny.v1.json')).default
 const migrations=inject('migrations') as D1Migration[]
 const quote=(identifier:string)=>`"${identifier.replaceAll('"','""')}"`
 const tableQuery="SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE '_cf_%' AND name NOT IN ('d1_migrations','operator_sessions','native_requester_sessions','native_magic_links','local_auth_outbox') ORDER BY name"
 await applyD1Migrations(env.DB,migrations.filter(m=>m.name<'0009'))
 await populatePreviousPennySample(env.DB,sample)
 const historicOperators=(await env.DB.prepare('SELECT id,email FROM operators ORDER BY id').all<{id:string;email:string}>()).results
 const legacyOwner=await env.DB.prepare('SELECT id FROM operators ORDER BY id LIMIT 1').first<string>('id'),stamp=new Date().toISOString()
 await env.DB.prepare('INSERT INTO operator_sessions(id,operator_id,token_hash,expires_at,last_used_at,created_at,updated_at) VALUES(?,?,?,?,?,?,?)').bind('old-session',legacyOwner,'prior-sha-hash','2099-01-01',stamp,stamp,stamp).run()

 const bytes=new Uint8Array([137,80,78,71,42]);await env.FILES.put('upgrade-preserved-bytes',bytes)
 const tables=(await env.DB.prepare(tableQuery).all<{name:string}>()).results
 const historical=await Promise.all(tables.map(async table=>({
  name:table.name,
  columns:(await env.DB.prepare(`PRAGMA table_info(${quote(table.name)})`).all<{name:string}>()).results.map(column=>column.name),
 })))
 const before=await env.DB.batch(historical.map(table=>env.DB.prepare(`SELECT ${table.columns.map(quote).join(',')} FROM ${quote(table.name)} ORDER BY rowid`)))
 // Populate the previous head through 0095 before applying additive Discord
 // capture tables, and compare every pre-existing column/row on upgrade and repeat.
 await applyD1Migrations(env.DB,migrations.filter(m=>m.name>='0009'&&m.name<'0096'))
 const releasedTables=(await env.DB.prepare(tableQuery).all<{name:string}>()).results
 const released=await Promise.all(releasedTables.map(async table=>({name:table.name,columns:(await env.DB.prepare(`PRAGMA table_info(${quote(table.name)})`).all<{name:string}>()).results.map(column=>column.name)})))
 const releasedRows=await env.DB.batch(released.map(table=>env.DB.prepare(`SELECT ${table.columns.map(quote).join(',')} FROM ${quote(table.name)} ORDER BY rowid`)))
 await applyD1Migrations(env.DB,migrations.filter(m=>m.name>='0096'&&m.name<'0097'))
 const upgradedRows=await env.DB.batch(released.map(table=>env.DB.prepare(`SELECT ${table.columns.map(quote).join(',')} FROM ${quote(table.name)} ORDER BY rowid`)))
 expect(upgradedRows.map(result=>result.results)).toEqual(releasedRows.map(result=>result.results))
 expect((await env.DB.prepare('SELECT * FROM penny_publication_schedules').all()).results).toEqual([])
 await applyD1Migrations(env.DB,migrations.filter(m=>m.name<'0097'))
 expect((await env.DB.batch(released.map(table=>env.DB.prepare(`SELECT ${table.columns.map(quote).join(',')} FROM ${quote(table.name)} ORDER BY rowid`)))).map(result=>result.results)).toEqual(upgradedRows.map(result=>result.results))
 const after=await env.DB.batch(historical.map(table=>env.DB.prepare(`SELECT ${table.columns.map(quote).join(',')} FROM ${quote(table.name)} ORDER BY rowid`)))
 expect(after.map(result=>result.results)).toEqual(before.map(result=>result.results))
 const applied=(await env.DB.prepare('SELECT name FROM d1_migrations ORDER BY name').all<{name:string}>()).results.map(row=>row.name)
 expect(applied).toEqual(migrations.filter(m=>m.name<'0097').map(migration=>migration.name).sort())
 const addedColumns=[
  {table:'notification_attempts',name:'recipient_email',type:'TEXT',notnull:0,dflt_value:null},
  {table:'notification_attempts',name:'event_message_id',type:'TEXT',notnull:0,dflt_value:null},
  {table:'requester_update_permissions',name:'suppressed_at',type:'TEXT',notnull:0,dflt_value:null},
  {table:'requester_addresses',name:'verification_epoch',type:'INTEGER',notnull:1,dflt_value:'0'},
  {table:'notification_attempts',name:'recipient_verification_epoch',type:'INTEGER',notnull:0,dflt_value:null},
 ] as const
 for(const expected of addedColumns){
  const column=(await env.DB.prepare(`PRAGMA table_info(${quote(expected.table)})`).all<{name:string;type:string;notnull:number;dflt_value:string|null}>()).results.find(candidate=>candidate.name===expected.name)
  expect(column,`${expected.table}.${expected.name} added by 0011`).toMatchObject({name:expected.name,type:expected.type,notnull:expected.notnull,dflt_value:expected.dflt_value})
 }
 expect(await env.DB.prepare('SELECT COUNT(*) AS count FROM requester_addresses WHERE verification_epoch!=0').first()).toEqual({count:0})
 expect(await env.DB.prepare('SELECT COUNT(*) AS count FROM requester_update_permissions p JOIN requester_addresses a ON a.id=p.requester_address_id WHERE p.suppressed_at IS NOT a.suppressed_at').first()).toEqual({count:0})
 expect(new Uint8Array(await (await env.FILES.get('upgrade-preserved-bytes'))!.arrayBuffer())).toEqual(bytes)
 expect(await env.DB.prepare('SELECT revoked_at FROM operator_sessions WHERE id=?').bind('old-session').first()).toMatchObject({revoked_at:expect.any(String)})
 expect((await env.DB.prepare('SELECT * FROM oa_sessions').all()).results).toEqual([])
 expect((await env.DB.prepare('SELECT id,email,status FROM oa_operators ORDER BY id').all()).results).toEqual(historicOperators.map(o=>({...o,status:'active'})))
 expect(await env.DB.prepare('SELECT COUNT(*) AS count FROM oa_operators').first()).toEqual(await env.DB.prepare('SELECT COUNT(*) AS count FROM operators').first())
 // Populate the previous Discord head before the source-check claim upgrade.
 const evidenceId=await env.DB.prepare('SELECT id FROM evidence_items ORDER BY id LIMIT 1').first<string>('id')
 const jobId='120000000000000001/120000000000000002/130000000000000001'
 await env.DB.prepare("UPDATE evidence_items SET source_type='discord' WHERE id=?").bind(evidenceId).run()
 await env.DB.prepare("INSERT INTO penny_discord_jobs(id,guild_id,channel_id,message_id,capturer_id,trigger_kind,owner_id,owner_version,actor_id,revision,state,evidence_id,created_at,updated_at) VALUES(?,'120000000000000001','120000000000000002','130000000000000001','120000000000000005','command',?,1,?,1,'done',?,?,?)").bind(jobId,legacyOwner,legacyOwner,evidenceId,stamp,stamp).run()
 await env.DB.prepare("INSERT INTO penny_discord_sources(evidence_id,job_id,guild_id,channel_id,message_id,jump_url,capturer_id,source_hash,source_state,next_check) VALUES(?,?,'120000000000000001','120000000000000002','130000000000000001','https://discord.com/channels/120000000000000001/120000000000000002/130000000000000001','120000000000000005',?,'current',?)").bind(evidenceId,jobId,'a'.repeat(64),stamp).run()
 const {digest}=await import('@/core/features/auth/native-tokens')
 await env.DB.prepare('INSERT INTO penny_discord_receipts(source_digest,created_at) VALUES(?,?)').bind(await digest(jobId),stamp).run()
 const priorTables=(await env.DB.prepare(tableQuery).all<{name:string}>()).results
 const prior=await Promise.all(priorTables.map(async table=>({name:table.name,columns:(await env.DB.prepare(`PRAGMA table_info(${quote(table.name)})`).all<{name:string}>()).results.map(column=>column.name)})))
 const snapshot=async()=> (await env.DB.batch(prior.map(table=>env.DB.prepare(`SELECT ${table.columns.map(quote).join(',')} FROM ${quote(table.name)} ORDER BY rowid`)))).map(result=>result.results)
 const discordBefore=await snapshot()
 await applyD1Migrations(env.DB,migrations.filter(m=>m.name<'0098'))
 expect(await snapshot()).toEqual(discordBefore)
 await applyD1Migrations(env.DB,migrations.filter(m=>m.name<'0098'))
 expect(await snapshot()).toEqual(discordBefore)
 // Snapshot the populated immediate predecessor before the additive Help Scout migration.
 const previousTables=await Promise.all((await env.DB.prepare(tableQuery).all<{name:string}>()).results.map(async table=>({
  name:table.name,columns:(await env.DB.prepare(`PRAGMA table_info(${quote(table.name)})`).all<{name:string}>()).results.map(column=>column.name),
 })))
 // Additive agent attribution adds columns. Compare every pre-upgrade column
 // and row, as above, without treating an expanded schema as changed history.
 const currentSnapshot=async()=> (await env.DB.batch(previousTables.map(table=>env.DB.prepare(`SELECT ${table.columns.map(quote).join(',')} FROM ${quote(table.name)} ORDER BY rowid`)))).map(result=>result.results)
 const previousRows=await currentSnapshot()
 await applyD1Migrations(env.DB,migrations.filter(m=>m.name<'0099'))
 expect(await currentSnapshot()).toEqual(previousRows)
 await applyD1Migrations(env.DB,migrations.filter(m=>m.name<'0099'))
 expect(await currentSnapshot()).toEqual(previousRows)
 // Preserve every immediate-main table and column when browser capture is appended.
 const browserPredecessor=(await env.DB.prepare(tableQuery).all<{name:string}>()).results
 const browserSnapshot=async()=> (await env.DB.batch(browserPredecessor.map(table=>env.DB.prepare(`SELECT * FROM ${quote(table.name)} ORDER BY rowid`)))).map(result=>result.results)
 const browserBefore=await browserSnapshot()
 await applyD1Migrations(env.DB,migrations.filter(m=>m.name<'0100'))
 expect(await browserSnapshot()).toEqual(browserBefore)
 await applyD1Migrations(env.DB,migrations.filter(m=>m.name<'0100'))
 expect(await browserSnapshot()).toEqual(browserBefore)
 // Agent attribution expands existing rows. Preserve all predecessor columns
 // and originals across the appended agent migrations and a repeated no-op.
 const agentPredecessor=await Promise.all((await env.DB.prepare(tableQuery).all<{name:string}>()).results.map(async table=>({
  name:table.name,columns:(await env.DB.prepare(`PRAGMA table_info(${quote(table.name)})`).all<{name:string}>()).results.map(column=>column.name),
 })))
 const agentSnapshot=async()=> (await env.DB.batch(agentPredecessor.map(table=>env.DB.prepare(`SELECT ${table.columns.map(quote).join(',')} FROM ${quote(table.name)} ORDER BY rowid`)))).map(result=>result.results)
 const agentBefore=await agentSnapshot()
 await applyD1Migrations(env.DB,migrations.filter(m=>m.name<'0107'))
 expect(await agentSnapshot()).toEqual(agentBefore)
 await applyD1Migrations(env.DB,migrations.filter(m=>m.name<'0107'))
 expect(await agentSnapshot()).toEqual(agentBefore)
 expect(new Uint8Array(await (await env.FILES.get('upgrade-preserved-bytes'))!.arrayBuffer())).toEqual(bytes)
 // Preserve the populated immediate predecessor, including Help Scout custody,
 // when adding survey capture. Repeat must not rewrite any prior row or SQL.
 await env.DB.prepare("INSERT INTO penny_helpscout_connection(id,mailbox_id,tag,sidebar_user_id,owner_id,owner_version,actor_id,revision,enabled,purge_days,created_at,updated_at) VALUES('upgrade-helpscout',1,'selected',2,?,1,?,1,0,7,?,?)").bind(legacyOwner,legacyOwner,stamp,stamp).run()
 await env.DB.prepare('INSERT INTO penny_helpscout_receipts(source_digest) VALUES(?)').bind('b'.repeat(64)).run()
 const surveyPreviousTables=(await env.DB.prepare(tableQuery).all<{name:string}>()).results
 const surveyPreviousSnapshot=async()=> (await env.DB.batch(surveyPreviousTables.map(table=>env.DB.prepare(`SELECT * FROM ${quote(table.name)} ORDER BY rowid`)))).map(result=>result.results)
 const surveyPreviousRows=await surveyPreviousSnapshot()
 await applyD1Migrations(env.DB,migrations.filter(m=>m.name<'0109'))
 expect(await surveyPreviousSnapshot()).toEqual(surveyPreviousRows)
 const suggestionPreviousTables=(await env.DB.prepare(tableQuery).all<{name:string}>()).results
 const suggestionSnapshot=async()=> (await env.DB.batch(suggestionPreviousTables.map(table=>env.DB.prepare(`SELECT * FROM ${quote(table.name)} ORDER BY rowid`)))).map(result=>result.results)
 const suggestionPreviousRows=await suggestionSnapshot()
 await applyD1Migrations(env.DB,migrations.filter(m=>m.name<'0115'))
 const billingPredecessor=(await env.DB.prepare(tableQuery).all<{name:string}>()).results
 const billingSnapshot=async()=> (await env.DB.batch(billingPredecessor.map(table=>env.DB.prepare(`SELECT * FROM ${quote(table.name)} ORDER BY rowid`)))).map(result=>result.results)
 const billingBefore=await billingSnapshot()
 await applyD1Migrations(env.DB,migrations.filter(m=>m.name<'0116'))
 const supportPredecessor=(await env.DB.prepare(tableQuery).all<{name:string}>()).results
 const supportSnapshot=async()=> (await env.DB.batch(supportPredecessor.map(table=>env.DB.prepare(`SELECT * FROM ${quote(table.name)} ORDER BY rowid`)))).map(result=>result.results)
 const supportBefore=await supportSnapshot()
 await applyD1Migrations(env.DB,migrations)
 expect(await surveyPreviousSnapshot()).toEqual(surveyPreviousRows)
 expect(await suggestionSnapshot()).toEqual(suggestionPreviousRows)
 expect(await billingSnapshot()).toEqual(billingBefore)
 expect(await supportSnapshot()).toEqual(supportBefore)
 expect((await env.DB.prepare('SELECT * FROM penny_support_cases').all()).results).toEqual([])
 await applyD1Migrations(env.DB,migrations)
 expect(await surveyPreviousSnapshot()).toEqual(surveyPreviousRows)
 expect(await suggestionSnapshot()).toEqual(suggestionPreviousRows)
 expect(await billingSnapshot()).toEqual(billingBefore)
 expect(await supportSnapshot()).toEqual(supportBefore)
 expect((await env.DB.prepare('SELECT * FROM penny_support_cases').all()).results).toEqual([])
 expect((await env.DB.prepare('PRAGMA foreign_key_check').all()).results).toEqual([])
})

it('[EVID-002 DATA-001] an existing support conversation survives the case history upgrade and repeat',async()=>{
 const {reset}=await import('cloudflare:test');await reset()
 const {call,owner}=await import('./support')
 const migrations=inject('migrations') as D1Migration[]
 await applyD1Migrations(env.DB,migrations.filter(m=>m.name<'0117'))
 const operator=await owner()
 const supportCase={source:'desk',caseRef:'Existing/42'}
 const capture=await call('/api/operator/evidence',{sourceType:'support_conversation',supportCase,
  wording:'Existing excerpt',observedAt:'2026-12-18T10:00:00Z'},operator)
 expect(capture.status).toBe(201)
 const {id}=await capture.json() as {id:string}
 for(let pass=0;pass<2;pass++){
  await applyD1Migrations(env.DB,migrations)
  const result=await call('/api/operator/support-case?'+new URLSearchParams(supportCase),undefined,operator)
  expect(await result.json()).toMatchObject({...supportCase,status:'open',revision:0,ownerOperatorId:null,history:[],evidence:[{id}]})
 }
})

it('[NOTIFY-007 DATA-001] predecessor sidebar replies retain delivery state across upgrade and repeat', async () => {
 const { reset } = await import('cloudflare:test')
 const { owner } = await import('./support')
 const { good } = await import('./ownership-fixture')
 await reset()
 const migrations = inject('migrations') as D1Migration[]
 await applyD1Migrations(env.DB, migrations.filter(m => m.name < '0118'))
 const operator = await owner()
 await good('/api/operator/boards', { slug: 'follow-up', name: 'Follow up', visibility: 'public' }, operator, 'POST', 201)
 const now = new Date().toISOString()
 const request = await good('/api/operator/requests', { title: 'Legacy feature', description: 'Existing', boardSlug: 'follow-up' }, operator, 'POST', 201)
 const evidence = await good('/api/operator/evidence', { sourceType: 'support_conversation', wording: 'Existing ticket', observedAt: now }, operator, 'POST', 201)
 const actor = await env.DB.prepare('SELECT id FROM operators LIMIT 1').first<string>('id')
 await env.DB.batch([
  env.DB.prepare(`INSERT INTO penny_helpscout_connection(id,mailbox_id,tag,sidebar_user_id,owner_id,owner_version,actor_id,revision,enabled,purge_days,created_at,updated_at)
    VALUES('prior',1,'feedback',2,?,1,?,1,0,7,?,?)`).bind(actor,actor,now,now),
  env.DB.prepare(`INSERT INTO penny_helpscout_captures(connection_id,conversation_id,revision,trigger_kind,mailbox_id,capture_tag,state,evidence_id,request_id,created_at,updated_at)
    VALUES('prior',101,1,'tag',1,'feedback','done',?,?,?,?)`).bind(evidence.id,request.id,now,now),
 ])
 const states = ['draft', 'unknown', 'sent', 'held']
 await env.DB.batch(states.map(state => env.DB.prepare(`INSERT INTO penny_helpscout_replies
   (id,evidence_id,request_id,status_id,body,state,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?)`)
   .bind(crypto.randomUUID(), evidence.id, request.id, crypto.randomUUID(), 'Retained ' + state, state, now, now)))
 const rows = async () => (await env.DB.prepare('SELECT * FROM penny_helpscout_replies ORDER BY id').all()).results
 const expected = (await rows()).map(row => ({ ...row, remote_state: 'none', remote_thread_id: null, draft_revision: 0, draft_source: null }))
 for (let pass = 0; pass < 2; pass++) {
  await applyD1Migrations(env.DB, migrations)
  expect(await rows()).toEqual(expected)
  expect((await env.DB.prepare('SELECT * FROM penny_support_cases').all()).results)
    .toEqual([{ evidence_id: evidence.id, source: 'helpscout:prior', case_ref: '101' }])
 }
})
