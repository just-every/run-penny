import { NativeError } from '../auth/native-tokens'
import { RequestLifecycleError } from '../requests/lifecycle-types'
import { moderateNativeRequest } from '../requests/native-moderation'
import { moderateComment, nobodyFollows } from '../requests/moderation-repository'
import { pendingMergePeople } from '../requests/merge-notices'

/** Both are off unless asked for: the owner says that the old service showed names, and that its public comments may return. */
export interface AsItStood { names?: boolean; comments?: boolean }
interface Candidate { slug: string; id: string | null; imported: number; title: string; description: string; state: string; published: number; merged: number; withdrawn: number; revision: string; created: string; board: string; visibility: string; archived: number; notice: number; author: string | null }
const heldReason = (row: Candidate): string | null =>
  !row.id ? 'No such request.'
  : !row.imported ? 'Not an imported request. Review it with penny.moderation.decide.'
  : row.published ? 'Already published.'
  : row.merged ? 'Merged into another request.'
  : row.withdrawn ? 'Withdrawn.'
  : row.state !== 'awaiting_review' ? 'A person already decided this request.'
  : row.visibility !== 'public' || row.archived ? 'Its board is private or archived.'
  : row.revision !== row.created ? 'It changed after the import. Review it with penny.moderation.decide.'
  : row.notice ? 'Customers of a request joined to it would be emailed. Publish it with penny.moderation.decide.'
  : null

/** Imported comments that anyone could read in the old service and nobody here has decided.
 * Staff-only and private comments carry historical_private and are never in this list. */
const publicComments = `FROM json_each(?) named JOIN requests r ON r.slug=named.value JOIN boards b ON b.id=r.board_id
  JOIN request_comments c ON c.request_id=r.id JOIN feedback_import_records source ON source.target_kind='comments' AND source.target_id=c.id
  LEFT JOIN requesters author ON author.id=c.requester_id
  WHERE b.visibility='public' AND b.archived_at IS NULL AND r.withdrawn_at IS NULL AND c.historical_private=0 AND c.moderation_state='awaiting_review' AND c.updated_at=c.created_at`
/** Each comment is its own decision and transaction, so one call takes this many. Naming the same requests again takes the next. */
export const commentsPerCall = 100
export const countPublicComments = async (db: D1Database, slugs: string[]): Promise<number> =>
  (await db.prepare(`SELECT COUNT(*) n ${publicComments}`).bind(JSON.stringify(slugs)).first<{ n: number }>())!.n

async function publishComments(db: D1Database, actor: string, slugs: string[], names: boolean) {
  const { results } = await db.prepare(`SELECT c.id,c.created_at AS written,author.display_name AS author ${publicComments} AND r.published_at IS NOT NULL AND ${nobodyFollows} ORDER BY c.created_at,c.id LIMIT ?`)
    .bind(JSON.stringify(slugs), commentsPerCall).all<{ id: string; written: string; author: string | null }>()
  let published = 0
  for (const row of results) {
    try {
      await moderateComment({ binding: db }, { operatorId: actor, verdict: 'approved', commentId: row.id, publicAuthorDisplayName: (names && row.author) || 'Requester', asWritten: row.written, now: new Date().toISOString() })
      published++
    } catch (error) { if (!(error instanceof RequestLifecycleError)) throw error }
  }
  return { published, stillHeld: await countPublicComments(db, slugs) }
}

/** Publication of imported requests stays a distinct native decision per request
 * (IMP-002.3): the same moderation event, audit and claim, taken on a named list. */
export async function publishImported(db: D1Database, actor: string, slugs: string[], { names = false, comments = false }: AsItStood = {}) {
  const { results } = await db.prepare(`SELECT named.value AS slug,r.id,r.title,r.description,r.moderation_state AS state,r.published_at IS NOT NULL AS published,author.display_name AS author,
    r.merged_into_request_id IS NOT NULL AS merged,r.withdrawn_at IS NOT NULL AS withdrawn,r.updated_at AS revision,r.created_at AS created,b.slug AS board,b.visibility,b.archived_at IS NOT NULL AS archived,
    EXISTS(SELECT 1 FROM feedback_import_records source WHERE source.target_kind='posts' AND source.target_id=r.id) AS imported,EXISTS(${pendingMergePeople('r.id')}) AS notice
    FROM json_each(?) named LEFT JOIN requests r ON r.slug=named.value LEFT JOIN boards b ON b.id=r.board_id LEFT JOIN requesters author ON author.id=r.author_requester_id ORDER BY named.key`).bind(JSON.stringify(slugs)).all<Candidate>()
  const published: string[] = [], held: { slug: string; reason: string }[] = []
  for (const row of results) {
    const reason = heldReason(row)
    if (reason) { held.push({ slug: row.slug, reason }); continue }
    try {
      await moderateNativeRequest({ database: { binding: db } }, actor, row.slug, { verdict: 'approved', title: row.title, description: row.description, boardSlug: row.board, displayName: (names && row.author) || 'Requester', silent: true }, row.revision)
      published.push(row.slug)
    } catch (error) {
      if (!(error instanceof NativeError) || error.status !== 409) throw error
      held.push({ slug: row.slug, reason: 'It changed while this list was being published. Read it again.' })
    }
  }
  return { published, held, ...(comments ? { comments: await publishComments(db, actor, slugs, names) } : {}) }
}
