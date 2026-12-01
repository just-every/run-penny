import { applyD1Migrations,type D1Migration } from 'cloudflare:test'
import { env } from 'cloudflare:workers'
import { expect,inject,it } from 'vitest'
it('[BASE-OPS-002 DATA-001 REL-014 AI-010 AI-008] populated previous-head data and originals survive Discord, Help Scout, browser capture, agent, survey and saved roadmap and scorecard upgrades and repeat',async()=>{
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
 const snapshotOfPredecessor=async()=>{
  const tables=(await env.DB.prepare(tableQuery).all<{name:string}>()).results
  const queries=await Promise.all(tables.map(async table=>{
   const columns=(await env.DB.prepare(`PRAGMA table_info(${quote(table.name)})`).all<{name:string}>()).results
   return env.DB.prepare(`SELECT ${columns.map(column=>quote(column.name)).join(',')} FROM ${quote(table.name)} ORDER BY rowid`)
  }))
  return async()=> (await env.DB.batch(queries)).map(result=>result.results)
 }
 const surveyPreviousSnapshot=await snapshotOfPredecessor()
 const surveyPreviousRows=await surveyPreviousSnapshot()
 await applyD1Migrations(env.DB,migrations.filter(m=>m.name<'0109'))
 expect(await surveyPreviousSnapshot()).toEqual(surveyPreviousRows)
 const suggestionSnapshot=await snapshotOfPredecessor()
 const suggestionPreviousRows=await suggestionSnapshot()
 const previousModerationHead=migrations.filter(m=>m.name<'0116')
 await applyD1Migrations(env.DB,previousModerationHead)
 expect(await surveyPreviousSnapshot()).toEqual(surveyPreviousRows)
 expect(await suggestionSnapshot()).toEqual(suggestionPreviousRows)
 await applyD1Migrations(env.DB,previousModerationHead)
 expect(await surveyPreviousSnapshot()).toEqual(surveyPreviousRows)
 expect(await suggestionSnapshot()).toEqual(suggestionPreviousRows)
 // Moderation adds columns to populated tables. Compare every predecessor cell.
 const moderationPredecessor=await Promise.all((await env.DB.prepare(tableQuery).all<{name:string}>()).results.map(async table=>({
  name:table.name,columns:(await env.DB.prepare(`PRAGMA table_info(${quote(table.name)})`).all<{name:string}>()).results.map(column=>column.name),
 })))
 const moderationSnapshot=async()=> (await env.DB.batch(moderationPredecessor.map(table=>env.DB.prepare(`SELECT ${table.columns.map(quote).join(',')} FROM ${quote(table.name)} ORDER BY rowid`)))).map(result=>result.results)
 const moderationBefore=await moderationSnapshot()
 const throughModeration=migrations.filter(m=>m.name<'0117')
 await applyD1Migrations(env.DB,throughModeration)
 expect(await moderationSnapshot()).toEqual(moderationBefore)
 await applyD1Migrations(env.DB,throughModeration)
 expect(await moderationSnapshot()).toEqual(moderationBefore)
 const correctionMigration=migrations.find(migration=>migration.name.startsWith('0117_'))!
 const correctionPredecessor=await Promise.all((await env.DB.prepare(tableQuery).all<{name:string}>()).results.map(async table=>({
  name:table.name, columns:(await env.DB.prepare(`PRAGMA table_info(${quote(table.name)})`).all<{name:string}>()).results.map(column=>column.name),
 })))
 const correctionSnapshot=async()=> (await env.DB.batch(correctionPredecessor.map(table=>
  env.DB.prepare(`SELECT ${table.columns.map(quote).join(',')} FROM ${quote(table.name)} ORDER BY rowid`)))).map(result=>result.results)
 const beforeCorrections=await correctionSnapshot()
 await applyD1Migrations(env.DB,[correctionMigration])
 expect(await correctionSnapshot()).toEqual(beforeCorrections)
 expect((await env.DB.prepare('SELECT * FROM penny_published_edits').all()).results).toEqual([])
 const roadmapCorrectionMigration=migrations.find(migration=>migration.name.startsWith('0118_'))!
 await applyD1Migrations(env.DB,[roadmapCorrectionMigration])
 expect(await correctionSnapshot()).toEqual(beforeCorrections)
 expect((await env.DB.prepare('SELECT * FROM penny_published_roadmap_edits').all()).results).toEqual([])
 await applyD1Migrations(env.DB,migrations.filter(m=>m.name<'0119'))
 expect(await correctionSnapshot()).toEqual(beforeCorrections)
 await applyD1Migrations(env.DB,migrations.filter(m=>m.name<'0119'))
 const roadmapPreviousTables=(await env.DB.prepare(tableQuery).all<{name:string}>()).results
 const roadmapSnapshot=async()=> (await env.DB.batch(roadmapPreviousTables.map(table=>env.DB.prepare(`SELECT * FROM ${quote(table.name)} ORDER BY rowid`)))).map(result=>result.results)
 const roadmapBefore=await roadmapSnapshot()
 const ledgerBefore=(await env.DB.prepare('SELECT * FROM d1_migrations ORDER BY id').all()).results
 await applyD1Migrations(env.DB,migrations.filter(m=>m.name<'0120'))
 expect(await roadmapSnapshot()).toEqual(roadmapBefore)
 expect((await env.DB.prepare('SELECT * FROM penny_roadmap_views').all()).results).toEqual([])
 const legacyView={id:'01J00000000000000000000000',name:'Earlier release calendar',created_at:stamp}
 await env.DB.prepare('INSERT INTO penny_roadmap_views(id,name,created_at,definition_json) VALUES(?,?,?,?)')
  .bind(legacyView.id,legacyView.name,legacyView.created_at,JSON.stringify({theme:'linked-tag-id',tag:'another tag',layout:'month'})).run()
 await applyD1Migrations(env.DB,migrations.filter(m=>m.name<'0121'))
 const savedView=await env.DB.prepare('SELECT * FROM penny_roadmap_views WHERE id=?').bind(legacyView.id).first<{id:string;name:string;created_at:string;definition_json:string}>()
 expect(savedView).toMatchObject(legacyView)
 expect(JSON.parse(savedView!.definition_json)).toEqual({linkedTag:'linked-tag-id',tag:'another tag',layout:'month'})
 expect(await roadmapSnapshot()).toEqual(roadmapBefore)
 expect((await env.DB.prepare('SELECT * FROM penny_roadmap_themes').all()).results).toEqual([])
 const ledgerAfter=(await env.DB.prepare('SELECT * FROM d1_migrations ORDER BY id').all()).results
 expect(ledgerAfter.slice(0,ledgerBefore.length)).toEqual(ledgerBefore)
 expect(ledgerAfter.slice(ledgerBefore.length).map(row=>row.name)).toEqual(migrations.filter(m=>m.name>='0119'&&m.name<'0121').map(m=>m.name))
 await applyD1Migrations(env.DB,migrations.filter(m=>m.name<'0121'))
 expect(await roadmapSnapshot()).toEqual(roadmapBefore)
 expect(await env.DB.prepare('SELECT * FROM penny_roadmap_views WHERE id=?').bind(legacyView.id).first()).toEqual(savedView)
 expect((await env.DB.prepare('SELECT * FROM d1_migrations ORDER BY id').all()).results).toEqual(ledgerAfter)
 expect(new Uint8Array(await (await env.FILES.get('upgrade-preserved-bytes'))!.arrayBuffer())).toEqual(bytes)
 await env.DB.prepare("INSERT INTO penny_priority_views(id,owner_id,name,shared,definition_json,revision,created_at,updated_at) VALUES('previous-view',?,'Previous view',1,'{}',1,?,?)").bind(legacyOwner,stamp,stamp).run()
 const scorecardPreviousTables=(await env.DB.prepare(tableQuery).all<{name:string}>()).results
 const scorecardSnapshot=async()=> (await env.DB.batch(scorecardPreviousTables.map(table=>env.DB.prepare(`SELECT * FROM ${quote(table.name)} ORDER BY rowid`)))).map(result=>result.results)
 const scorecardPreviousRows=await scorecardSnapshot()
 await applyD1Migrations(env.DB,migrations.filter(m=>m.name<'0123'))
 expect(await scorecardSnapshot()).toEqual(scorecardPreviousRows)
 await applyD1Migrations(env.DB,migrations.filter(m=>m.name<'0123'))
 expect(await scorecardSnapshot()).toEqual(scorecardPreviousRows)
 // Keep every retained column and row on the populated predecessor of the
 // comment-thread migration. Existing flat comments and request files keep
 // their association and receive no parent or comment link.
 const requestId=await env.DB.prepare('SELECT request_id FROM request_comments ORDER BY id LIMIT 1').first<string>('request_id')
 const {fileDigest}=await import('@/core/features/requests/attachment-upload')
 await env.DB.batch([
  env.DB.prepare(`INSERT INTO attachments(id,request_id,storage_key,original_filename,content_type,byte_size,public_state,created_at,updated_at)
   VALUES('upgrade-file',?,'upgrade-preserved-bytes','original.png','image/png',?,'operator_only',?,?)`).bind(requestId,bytes.length,stamp,stamp),
  env.DB.prepare(`INSERT INTO request_attachment_uploads(id,request_id,storage_key,original_filename,content_type,byte_size,sha256,created_at,updated_at)
   VALUES('upgrade-pending-file',?,'upgrade-pending-bytes','pending.png','image/png',?,?,?,?)`).bind(requestId,bytes.length,await fileDigest(bytes.buffer),stamp,stamp),
 ])
 await env.FILES.put('upgrade-pending-bytes',bytes)
 const threadTables=await Promise.all(['request_comments','attachments','request_attachment_uploads'].map(async table=>({
  table,columns:(await env.DB.prepare(`PRAGMA table_info(${quote(table)})`).all<{name:string}>()).results.map(column=>column.name),
 })))
 const threadSnapshot=async()=>(await env.DB.batch(threadTables.map(({table,columns})=>env.DB.prepare(
  `SELECT ${columns.map(quote).join(',')} FROM ${quote(table)} ORDER BY rowid`)))).map(result=>result.results)
 const threadBefore=await threadSnapshot()
 await applyD1Migrations(env.DB,migrations.filter(m=>m.name<'0125'))
 expect(await threadSnapshot()).toEqual(threadBefore)
 expect(await env.DB.prepare('SELECT id FROM request_comments WHERE parent_comment_id IS NOT NULL').first()).toBeNull()
 expect(await env.DB.prepare("SELECT comment_id FROM attachments WHERE id='upgrade-file'").first()).toEqual({comment_id:null})
 expect(await env.DB.prepare("SELECT comment_id,requester_id FROM request_attachment_uploads WHERE id='upgrade-pending-file'").first()).toEqual({comment_id:null,requester_id:null})
 await applyD1Migrations(env.DB,migrations.filter(m=>m.name<'0125'))
 expect(await threadSnapshot()).toEqual(threadBefore)
 for(const key of ['upgrade-preserved-bytes','upgrade-pending-bytes'])expect(new Uint8Array(await (await env.FILES.get(key))!.arrayBuffer())).toEqual(bytes)
 const announcementPreviousTables=(await env.DB.prepare(tableQuery).all<{name:string}>()).results
 const releaseColumns=(await env.DB.prepare('PRAGMA table_info(releases)').all<{name:string}>()).results.map(column=>quote(column.name)).join(',')
 const announcementSnapshot=async()=> (await env.DB.batch(announcementPreviousTables.map(table=>env.DB.prepare(`SELECT ${table.name==='releases'?releaseColumns:'*'} FROM ${quote(table.name)} ORDER BY rowid`)))).map(result=>result.results)
 const announcementPreviousRows=await announcementSnapshot()
 const existingReleases=(await env.DB.prepare('SELECT id FROM releases ORDER BY id').all<{id:string}>()).results
 expect(existingReleases.length).toBeGreaterThan(0)
 await applyD1Migrations(env.DB,migrations.filter(m=>m.name<'0126'))
 expect(await announcementSnapshot()).toEqual(announcementPreviousRows)
 const notificationPolicy=await env.DB.prepare('SELECT id,notify_subscribers FROM releases ORDER BY id').all()
 expect(notificationPolicy.results).toEqual(existingReleases.map(row=>({...row,notify_subscribers:1})))
 await applyD1Migrations(env.DB,migrations.filter(m=>m.name<'0126'))
 expect(await announcementSnapshot()).toEqual(announcementPreviousRows)
 await applyD1Migrations(env.DB,migrations.filter(migration=>migration.name<'0127'))
 const formPreviousTables=(await env.DB.prepare(tableQuery).all<{name:string}>()).results
 const formPreviousSnapshot=async()=> (await env.DB.batch(formPreviousTables.map(table=>env.DB.prepare(`SELECT * FROM ${quote(table.name)} ORDER BY rowid`)))).map(result=>result.results)
 const formPreviousRows=await formPreviousSnapshot()
 await applyD1Migrations(env.DB,migrations.filter(migration=>migration.name<'0128'))
 expect(await formPreviousSnapshot()).toEqual(formPreviousRows)
 await applyD1Migrations(env.DB,migrations.filter(migration=>migration.name<'0128'))
 expect(await formPreviousSnapshot()).toEqual(formPreviousRows)
 const board = await env.DB.prepare('SELECT id FROM boards ORDER BY id LIMIT 1').first<string>('id')
 await env.DB.batch([
  env.DB.prepare("INSERT INTO penny_board_submission_forms(board_id,revision,questions_json,updated_at) VALUES(?,'previous-form','[]',?)").bind(board,stamp),
  env.DB.prepare("INSERT INTO requester_pending_actions(rowid,id,pending_token_hash,action_type,payload_json,expires_at,claimed_at,created_at,updated_at) VALUES(42,'previous-action','previous-session','vote',?,?,NULL,?,?)")
   .bind(JSON.stringify({type:'vote',slug:'sample-request',emailUpdates:false}), '2099-01-01', stamp, stamp),
 ])
 const heldPreviousTables=(await env.DB.prepare(tableQuery).all<{name:string}>()).results
 const heldPreviousSnapshot=async()=> (await env.DB.batch(heldPreviousTables.map(table=>env.DB.prepare(`SELECT * FROM ${quote(table.name)} ORDER BY rowid`)))).map(result=>result.results)
 const heldPreviousRows=await heldPreviousSnapshot()
 const ledger = async () => (await env.DB.prepare('SELECT name FROM d1_migrations ORDER BY id').all<{name:string}>()).results
 const routingMigration=migrations.find(m=>m.name.endsWith('_feedback_routing.sql'))!
 const priorRouting=migrations.filter(m=>m.name<routingMigration.name)
 const previousLedger = await ledger()
 await applyD1Migrations(env.DB,priorRouting)
 expect(await heldPreviousSnapshot()).toEqual(heldPreviousRows)
 expect(await env.DB.prepare("SELECT rowid FROM requester_pending_actions WHERE id='previous-action'").first('rowid')).toBe(42)
 const upgradedLedger = await ledger()
 expect(upgradedLedger).toEqual([...previousLedger,...priorRouting.filter(migration=>migration.name>='0128').map(({name})=>({name}))])
 await applyD1Migrations(env.DB,priorRouting)
 expect(await heldPreviousSnapshot()).toEqual(heldPreviousRows)
 expect(await ledger()).toEqual(upgradedLedger)

 const routingPreviousTables=(await env.DB.prepare(tableQuery).all<{name:string}>()).results
 const routingSnapshot=async()=> (await env.DB.batch(routingPreviousTables.map(table=>env.DB.prepare(`SELECT * FROM ${quote(table.name)} ORDER BY rowid`)))).map(result=>result.results)
 const routingPreviousRows=await routingSnapshot()
 await applyD1Migrations(env.DB,[routingMigration])
 expect(await routingSnapshot()).toEqual(routingPreviousRows)
 expect((await env.DB.prepare('SELECT * FROM penny_feedback_rules').all()).results).toEqual([])
 expect((await env.DB.prepare('SELECT * FROM penny_feedback_capture_boards').all()).results).toEqual([])
 await applyD1Migrations(env.DB,[routingMigration])
 expect(await routingSnapshot()).toEqual(routingPreviousRows)
 expect((await env.DB.prepare('PRAGMA foreign_key_check').all()).results).toEqual([])
})
