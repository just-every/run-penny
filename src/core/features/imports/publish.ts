import { NativeError } from '../auth/native-tokens'
import { RequestLifecycleError } from '../requests/lifecycle-types'
import { moderateNativeRequest } from '../requests/native-moderation'
import { activeModerationAuthor, currentModerationRequest } from '../requests/moderation-claim'
import { moderateComment, nobodyFollows } from '../requests/moderation-repository'
import { pendingMergePeople } from '../requests/merge-notices'
import { requestStatusExpression, requestStatusLabelExpression } from '../requests/status-sql'

/** Both are off unless asked for: the owner says that the old service showed names, and that its public comments may return. */
export interface AsItStood { names?: boolean; comments?: boolean }
interface Candidate { slug: string; id: string | null; imported: number; own: number; title: string; description: string; state: string; status: string; label: string | null; eta: string | null; published: number; merged: number; withdrawn: number; revision: string; created: string; board: string; boardName: string; visibility: string; archived: number; notice: number; author: string | null }
const heldReason = (row: Candidate): string | null =>
  !row.id ? 'No such request.'
  : !row.imported && !row.own ? 'A customer wrote it here. Review it with penny.moderation.decide.'
  : row.published ? 'Already published.'
  : row.merged ? 'Merged into another request.'
  : row.withdrawn ? 'Withdrawn.'
  : row.state !== 'awaiting_review' ? 'A person already decided this request.'
  : row.visibility !== 'public' || row.archived ? 'Its board is private or archived.'
  : row.revision !== row.created ? 'It changed after it was brought in. Review it with penny.moderation.decide.'
  : row.notice ? 'Customers of a request joined to it would be emailed. Publish it with penny.moderation.decide.'
  : null

/** Each named request as it stands, with the reason it would be left alone and
 * the name it would show. The approver reads the same rows that publication acts on. */
export async function importedCandidates(db: D1Database, slugs: string[], names = false) {
  const { results } = await db.prepare(`SELECT named.value AS slug,r.id,r.title,r.description,r.moderation_state AS state,COALESCE(NULLIF(${requestStatusExpression},'unpublished'),'open') AS status,${requestStatusLabelExpression} AS label,r.public_eta AS eta,r.published_at IS NOT NULL AS published,
    r.merged_into_request_id IS NOT NULL AS merged,r.withdrawn_at IS NOT NULL AS withdrawn,r.updated_at AS revision,r.created_at AS created,b.slug AS board,b.name AS boardName,b.visibility,b.archived_at IS NOT NULL AS archived,author.display_name AS author,
    EXISTS(SELECT 1 FROM feedback_import_records source WHERE source.target_kind='posts' AND source.target_id=r.id) AS imported,
    r.author_requester_id IS NULL AND r.author_operator_id IS NOT NULL AS own,EXISTS(${pendingMergePeople('r.id')}) AS notice
    FROM json_each(?) named LEFT JOIN requests r ON r.slug=named.value LEFT JOIN boards b ON b.id=r.board_id LEFT JOIN requesters author ON author.id=r.author_requester_id ORDER BY named.key`).bind(JSON.stringify(slugs)).all<Candidate>()
  return results.map(row => ({ ...row, shown: (names && row.author) || 'Requester', reason: heldReason(row) }))
}
/** On its board for everyone now. A request taken down again keeps its first publication date. */
const isPublic = (row: Candidate) => Boolean(row.published) && row.state === 'approved'
export type ImportedCandidate = Awaited<ReturnType<typeof importedCandidates>>[number]

/** Imported comments that anyone could read in the old service and nobody here has decided.
 * Staff-only and private comments carry historical_private and are never in this list. */
const publicComments = `FROM json_each(?) named JOIN requests r ON r.slug=named.value JOIN boards b ON b.id=r.board_id
  JOIN request_comments c ON c.request_id=r.id JOIN feedback_import_records source ON source.target_kind='comments' AND source.target_id=c.id
  LEFT JOIN requesters author ON author.id=c.requester_id
  WHERE b.visibility='public' AND b.archived_at IS NULL AND c.historical_private=0 AND c.moderation_state='awaiting_review' AND c.updated_at=c.created_at
  AND ${currentModerationRequest('r')} AND ${activeModerationAuthor('c.requester_id')}`
/** Each comment is its own decision and transaction, so one call takes this many. Naming the same requests again takes the next. */
export const commentsPerCall = 100
const countPublicComments = async (db: D1Database, slugs: string[]): Promise<number> =>
  (await db.prepare(`SELECT COUNT(*) n ${publicComments}`).bind(JSON.stringify(slugs)).first<{ n: number }>())!.n

/** The comments one call puts back: on requests that are public, or become so in the
 * same call, and that nobody here follows. The approver reads these same rows. */
export async function importedComments(db: D1Database, requests: ImportedCandidate[], names = false) {
  const slugs = requests.map(row => row.slug), open = requests.filter(row => isPublic(row) || !row.reason).map(row => row.slug)
  const { results } = await db.prepare(`SELECT c.id,c.body,c.created_at AS written,r.slug,r.title,author.display_name AS author ${publicComments} AND ${nobodyFollows} ORDER BY c.created_at,c.id LIMIT ?`)
    .bind(JSON.stringify(open), commentsPerCall).all<{ id: string; body: string; written: string; slug: string; title: string; author: string | null }>()
  return { rows: results.map(row => ({ ...row, shown: (names && row.author) || 'Requester' })), left: await countPublicComments(db, slugs) - results.length }
}

/** Publication of requests brought in by an import, or written by the team from its
 * own records, stays a distinct native decision per request (IMP-002.3, REQ-029.2):
 * the same moderation event, audit and claim, taken on a named list. */
export async function publishImported(db: D1Database, actor: string, slugs: string[], { names = false, comments = false }: AsItStood = {}) {
  const published: string[] = [], held: { slug: string; reason: string }[] = []
  const candidates = await importedCandidates(db, slugs, names)
  // Read before anything is published, so these are the comments the approver read.
  const remarks = comments ? await importedComments(db, candidates, names) : undefined
  for (const row of candidates) {
    if (row.reason) { held.push({ slug: row.slug, reason: row.reason }); continue }
    try {
      await moderateNativeRequest({ database: { binding: db } }, actor, row.slug, { verdict: 'approved', title: row.title, description: row.description, boardSlug: row.board, displayName: row.shown, silent: true }, row.revision)
      published.push(row.slug)
    } catch (error) {
      if (!(error instanceof NativeError) || error.status !== 409) throw error
      held.push({ slug: row.slug, reason: 'It changed while this list was being published. Read it again.' })
    }
  }
  if (!remarks) return { published, held }
  const open = new Set([...published, ...candidates.filter(isPublic).map(row => row.slug)])
  let restored = 0
  for (const row of remarks.rows.filter(row => open.has(row.slug))) {
    try {
      await moderateComment({ binding: db }, { operatorId: actor, verdict: 'approved', commentId: row.id, publicAuthorDisplayName: row.shown, asWritten: row.written, now: new Date().toISOString() })
      restored++
    } catch (error) { if (!(error instanceof RequestLifecycleError)) throw error }
  }
  return { published, held, comments: { published: restored, stillHeld: await countPublicComments(db, slugs) } }
}
