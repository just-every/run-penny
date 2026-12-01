import { NativeError } from '../auth/native-tokens'
import type { Row, Table } from './archive'

// The last product schema before saved views, including Productboard's
// trigger-only migration. JSON backups keep their original digest on disk.
export const previousProductSchema = '7dee83562b69dcada226132d6bfb561836b6e5ca262a3e7b1ebae85201629003'

const addedTables = new Set([
 'penny_portal_brand_assets',
 'penny_evidence_suggestion_dismissals',
 'penny_feedback_rules', 'penny_feedback_capture_boards',
 'penny_saved_views', 'penny_published_edits', 'penny_published_roadmap_edits',
 'penny_roadmap_views', 'penny_roadmap_themes', 'penny_scorecards',
 'penny_scorecard_versions', 'penny_scorecard_scores', 'penny_named_roadmaps',
 'penny_named_roadmap_items', 'penny_board_submission_forms', 'penny_submission_answers',
 'penny_polls', 'penny_poll_answers', 'penny_objectives', 'penny_objective_features',
 'penny_objective_decisions', 'penny_objective_roadmap_items',
])

const addedColumns: Record<string, Row> = {
 penny_portal_branding: {company_name:null, website_url:null, theme:'light', logo_id:null, favicon_id:null},
 attachments: {publication_withdrawn_at:null, comment_id:null},
 boards: {moderation_mode:'hold'},
 releases: {notify_subscribers:1},
 request_attachment_uploads: {comment_id:null, requester_id:null},
 request_comment_edits: {hold_reason:null, not_screened:0, previous_body:null},
 request_comments: {hold_reason:null, not_screened:0, parent_comment_id:null},
 request_content_submissions: {hold_reason:null, not_screened:0, previous_title:null, previous_description:null},
 request_status_updates: {corrected_body:null},
 requester_addresses: {captured_mail_unsubscribed_at:null},
 requests: {hold_reason:null, not_screened:0},
}

export function previousArchiveTables(tables: Table[]): Table[] {
 return tables.filter(table=>!addedTables.has(table.name))
}

export function upgradePreviousArchive(tables: Table[], original: Record<string,Row[]>): Record<string,Row[]> {
 const data={...original}
 for(const table of tables){
  if(addedTables.has(table.name)){
   data[table.name]=[]
   continue
  }
  const defaults=addedColumns[table.name]
  if(!defaults)continue
  data[table.name]=original[table.name].map(row=>{
   if(Object.keys(defaults).some(column=>Object.hasOwn(row,column)))throw new NativeError('invalid_archive_columns',400)
   return {...row,...defaults}
  })
 }

 // Preserve withdrawals that predate the separate captured-contact opt-out.
 const earliestByRequester=new Map<Row[string],string>(),earliestByAddress=new Map<Row[string],string>()
 function retainEarliest(map: Map<Row[string],string>, id: Row[string], timestamp: Row[string]){
  const saved=map.get(id)
  if(typeof timestamp==='string'&&(!saved||timestamp<saved))map.set(id,timestamp)
 }
 for(const row of original.requester_notification_preferences)retainEarliest(earliestByRequester,row.requester_id,row.muted_at)
 for(const row of original.request_notification_mutes)retainEarliest(earliestByRequester,row.requester_id,row.created_at)
 for(const row of original.requester_update_permissions){
  if(row.source==='subscription')retainEarliest(earliestByAddress,row.requester_address_id,row.revoked_at)
 }
 for(const row of data.requester_addresses){
  const requesterWithdrawal=earliestByRequester.get(row.requester_id)
  const addressWithdrawal=earliestByAddress.get(row.id)
  row.captured_mail_unsubscribed_at=requesterWithdrawal&&addressWithdrawal
   ? (requesterWithdrawal<addressWithdrawal?requesterWithdrawal:addressWithdrawal)
   : requesterWithdrawal??addressWithdrawal??null
 }
 return data
}
