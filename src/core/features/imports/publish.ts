import { NativeError } from '../auth/native-tokens'
import { moderateNativeRequest } from '../requests/native-moderation'
import { pendingMergePeople } from '../requests/merge-notices'
import { requestStatusExpression, requestStatusLabelExpression } from '../requests/status-sql'

interface Candidate { slug: string; id: string | null; imported: number; own: number; title: string; description: string; state: string; status: string; label: string | null; eta: string | null; published: number; merged: number; withdrawn: number; revision: string; created: string; board: string; boardName: string; visibility: string; archived: number; notice: number }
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

/** Each named request as it stands, with the reason it would be left alone. The
 * approver reads the same rows that publication acts on. */
export async function importedCandidates(db: D1Database, slugs: string[]) {
  const { results } = await db.prepare(`SELECT named.value AS slug,r.id,r.title,r.description,r.moderation_state AS state,COALESCE(NULLIF(${requestStatusExpression},'unpublished'),'open') AS status,${requestStatusLabelExpression} AS label,r.public_eta AS eta,r.published_at IS NOT NULL AS published,
    r.merged_into_request_id IS NOT NULL AS merged,r.withdrawn_at IS NOT NULL AS withdrawn,r.updated_at AS revision,r.created_at AS created,b.slug AS board,b.name AS boardName,b.visibility,b.archived_at IS NOT NULL AS archived,
    EXISTS(SELECT 1 FROM feedback_import_records source WHERE source.target_kind='posts' AND source.target_id=r.id) AS imported,
    r.author_requester_id IS NULL AND r.author_operator_id IS NOT NULL AS own,EXISTS(${pendingMergePeople('r.id')}) AS notice
    FROM json_each(?) named LEFT JOIN requests r ON r.slug=named.value LEFT JOIN boards b ON b.id=r.board_id ORDER BY named.key`).bind(JSON.stringify(slugs)).all<Candidate>()
  return results.map(row => ({ ...row, reason: heldReason(row) }))
}

/** Publication of requests brought in by an import, or written by the team from its
 * own records, stays a distinct native decision per request (IMP-002.3, REQ-029.2):
 * the same moderation event, audit and claim, taken on a named list. */
export async function publishImported(db: D1Database, actor: string, slugs: string[]) {
  const published: string[] = [], held: { slug: string; reason: string }[] = []
  for (const row of await importedCandidates(db, slugs)) {
    if (row.reason) { held.push({ slug: row.slug, reason: row.reason }); continue }
    try {
      await moderateNativeRequest({ database: { binding: db } }, actor, row.slug, { verdict: 'approved', title: row.title, description: row.description, boardSlug: row.board, displayName: 'Requester', silent: true }, row.revision)
      published.push(row.slug)
    } catch (error) {
      if (!(error instanceof NativeError) || error.status !== 409) throw error
      held.push({ slug: row.slug, reason: 'It changed while this list was being published. Read it again.' })
    }
  }
  return { published, held }
}
