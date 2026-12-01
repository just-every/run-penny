import type { DatabaseConnection } from '@/core/platform/database'
import { activeCategoryOnBoardSql } from '../categories/category-policy'
import { createRequestId } from './lifecycle-ids'
import { RequestLifecycleError } from './lifecycle-types'
import { activeModerationAuthor } from './moderation-claim'
import { publicRequestPredicate } from './publication-predicate'
import { roadmapStatusFrom, roadmapStatusIdPattern, roadmapStatusWording } from './published-status-rows'
import type { PublishedEditReason } from './published-edit-reasons'

type Editor = { operatorId: string; now: string }
type CorrectionEditor = Editor & { reason?: PublishedEditReason }
type Wording = { title?: string; description?: string; categoryId?: string | null }

export const publishedEditFrom = `FROM requests r JOIN boards b ON b.id=r.board_id
  LEFT JOIN requesters author ON author.id=r.author_requester_id`

const currentCategoryName = '(SELECT name FROM request_categories WHERE id=r.category_id)'
export const publishedCommentEditable = (alias: string) => `${alias}.moderation_state='approved'
  AND ${alias}.published_at IS NOT NULL AND ${alias}.historical_private=0 AND ${activeModerationAuthor(`${alias}.requester_id`)}`

export async function correctPublishedRequest(database: DatabaseConnection, slug: string, input: Wording, editor: CorrectionEditor) {
  const db = database.binding
  const id = createRequestId()
  const title = input.title ?? null
  const description = input.description ?? null
  const category = input.categoryId ?? null
  const categorySupplied = Number(input.categoryId !== undefined)
  const validCategory = `(?=0 OR ? IS r.category_id OR ? IS NULL OR EXISTS(${activeCategoryOnBoardSql('?', 'r.board_id')}))`
  const change = `((? IS NOT NULL AND r.public_title IS NOT ?) OR
    (? IS NOT NULL AND r.public_description IS NOT ?) OR (?=1 AND r.category_id IS NOT ?))`
  const eligible = `WHERE r.slug=? AND ${publicRequestPredicate}`
  const [history, , , candidate] = await db.batch<{validCategory:number}>([
    db.prepare(`INSERT INTO penny_published_edits (id,request_id,editor_id,previous_title,previous_body,previous_category,created_at)
      SELECT ?,r.id,?,r.public_title,r.public_description,${currentCategoryName},?
      ${publishedEditFrom} ${eligible} AND ${validCategory} AND ${change} RETURNING 1`)
      .bind(id,editor.operatorId,editor.now,slug,categorySupplied,category,category,category,title,title,description,description,categorySupplied,category),
    db.prepare(`UPDATE requests SET public_title=COALESCE(?,public_title),public_description=COALESCE(?,public_description),
      category_id=CASE WHEN ?=1 THEN ? ELSE category_id END,updated_at=?
      WHERE id=(SELECT request_id FROM penny_published_edits WHERE id=?)`)
      .bind(title,description,categorySupplied,category,editor.now,id),
    editAudit(db,id,editor,'penny_published_edits','request_id','request','request.wording_edited',
      title === null && description === null ? 'category_correction' : 'wording_correction'),
    db.prepare(`SELECT ${validCategory} AS validCategory ${publishedEditFrom} ${eligible}`)
      .bind(categorySupplied,category,category,category,slug),
  ])
  if (history.results.length) return true
  if (!candidate.results.length) return false
  if (!candidate.results[0].validCategory) throw new RequestLifecycleError(400,'invalid_category','Choose an active category on this board.')
  return true
}

const publishedSubjects = {
  comment: {
    table: 'request_comments', key: 'comment_id', previous: 's.body',
    eligible: publishedCommentEditable('s'),
    change: 's.body IS NOT ?', set: 'body=?,edited_at=?,updated_at=?', action: 'request.comment_edited',
  },
  status_update: {
    table: 'request_status_updates', key: 'status_update_id', previous: 'COALESCE(s.corrected_body,s.body)',
    eligible: 's.published_at IS NOT NULL', change: 'COALESCE(s.corrected_body,s.body) IS NOT ?',
    set: 'corrected_body=?,updated_at=?', action: 'request.status_wording_edited',
  },
  attachment: {
    table: 'attachments', key: 'attachment_id', previous: 's.original_filename',
    eligible: "(s.public_state='published' OR s.publication_withdrawn_at IS NOT NULL)",
    change: 's.publication_withdrawn_at IS NULL',
    set: "public_state='operator_only',publication_withdrawn_at=?,updated_at=?", action: 'request.attachment_withdrawn',
  },
} as const

export function correctPublishedBody(database: DatabaseConnection, slug: string, kind: 'comment' | 'status_update', subjectId: string, body: string, editor: CorrectionEditor) {
  if (kind === 'status_update' && roadmapStatusIdPattern.test(subjectId)) {
    return correctRoadmapStatus(database.binding,slug,subjectId,body,editor)
  }
  return editPublishedSubject(database,slug,kind,subjectId,editor,body)
}

async function correctRoadmapStatus(db: D1Database, slug: string, subjectId: string, body: string, editor: CorrectionEditor) {
  const id = createRequestId()
  const selected = `${roadmapStatusFrom}
    JOIN requests r ON r.id=h.request_id JOIN boards b ON b.id=r.board_id
    LEFT JOIN requesters author ON author.id=r.author_requester_id
    WHERE r.slug=? AND h.id=? AND v.published_at IS NOT NULL AND ${publicRequestPredicate}`
  const [, , candidate] = await db.batch([
    db.prepare(`INSERT INTO penny_published_roadmap_edits (id,history_id,editor_id,version_number,previous_body,body,created_at)
      SELECT ?,h.id,?,1+COALESCE((SELECT MAX(version_number) FROM penny_published_roadmap_edits WHERE history_id=h.id),0),
        ${roadmapStatusWording},?,? ${selected} AND ${roadmapStatusWording} IS NOT ?`)
      .bind(id,editor.operatorId,body,editor.now,slug,subjectId,body),
    editAudit(db,id,editor,'penny_published_roadmap_edits','history_id','status_update','request.status_wording_edited','wording_correction'),
    db.prepare(`SELECT 1 ${selected}`).bind(slug,subjectId),
  ])
  if (!candidate.results.length) throw new RequestLifecycleError(404,'not_found','Published feedback not found.')
}

export function withdrawPublishedAttachment(database: DatabaseConnection, slug: string, subjectId: string, editor: CorrectionEditor) {
  return editPublishedSubject(database,slug,'attachment',subjectId,editor,null)
}

async function editPublishedSubject(database: DatabaseConnection, slug: string, kind: keyof typeof publishedSubjects, subjectId: string, editor: CorrectionEditor, body: string | null) {
  const db = database.binding
  const id = createRequestId()
  const subject = publishedSubjects[kind]
  const selected = `${publishedEditFrom} JOIN ${subject.table} s ON s.request_id=r.id
    WHERE r.slug=? AND s.id=? AND ${publicRequestPredicate} AND ${subject.eligible}`
  const match = kind === 'attachment' ? [] : [body]
  const values = kind === 'comment' ? [body,editor.now,editor.now] :
    kind === 'status_update' ? [body,editor.now] : [editor.now,editor.now]
  const [, , , candidate] = await db.batch([
    db.prepare(`INSERT INTO penny_published_edits (id,${subject.key},editor_id,previous_body,created_at)
      SELECT ?,s.id,?,${subject.previous},? ${selected} AND ${subject.change}`)
      .bind(id,editor.operatorId,editor.now,slug,subjectId,...match),
    db.prepare(`UPDATE ${subject.table} SET ${subject.set} WHERE id=(SELECT ${subject.key} FROM penny_published_edits WHERE id=?)`)
      .bind(...values,id),
    editAudit(db,id,editor,'penny_published_edits',subject.key,kind,subject.action,
      kind === 'attachment' ? 'attachment_withdrawal' : 'wording_correction'),
    db.prepare(`SELECT 1 ${selected}`).bind(slug,subjectId),
  ])
  if (!candidate.results.length) throw new RequestLifecycleError(404,'not_found','Published feedback not found.')
}

function editAudit(db: D1Database, id: string, editor: CorrectionEditor, table: 'penny_published_edits' | 'penny_published_roadmap_edits',
  key: string, kind: string, action: string, defaultReason: PublishedEditReason) {
  return db.prepare(`INSERT INTO audit_entries (id,actor_type,actor_id,action,entity_type,entity_id,occurred_at,details_json,created_at,updated_at)
    SELECT ?,'operator',?,?,${key},?,?,?,? FROM ${table} WHERE id=?`)
    .bind(createRequestId(),editor.operatorId,action,kind,editor.now,
      JSON.stringify({reason:editor.reason ?? defaultReason}),editor.now,editor.now,id)
}

export function preserveReviewedRequestWording(db: D1Database, requestId: string, title: string, description: string, editor: Editor, claimId: string) {
  return db.prepare(`INSERT INTO penny_published_edits (id,request_id,editor_id,previous_title,previous_body,previous_category,created_at)
    SELECT ?,r.id,?,r.public_title,r.public_description,${currentCategoryName},?
    FROM requests r WHERE r.id=? AND r.public_title IS NOT NULL AND (r.public_title IS NOT ? OR r.public_description IS NOT ?)
    AND EXISTS(SELECT 1 FROM request_moderation_events WHERE id=?)`)
    .bind(createRequestId(),editor.operatorId,editor.now,requestId,title,description,claimId)
}

export function preserveReviewedCommentWording(db: D1Database, commentId: string, body: string, editor: Editor, claimId: string) {
  return db.prepare(`INSERT INTO penny_published_edits (id,comment_id,editor_id,previous_body,created_at)
    SELECT ?,c.id,?,c.body,? FROM request_comments c
    WHERE c.id=? AND c.published_at IS NOT NULL AND c.moderation_state='approved' AND c.body IS NOT ?
    AND EXISTS(SELECT 1 FROM request_moderation_events WHERE id=?)`)
    .bind(createRequestId(),editor.operatorId,editor.now,commentId,body,claimId)
}
