import { noteAuthor } from '../requests/request-context-rows'

const size = 25
/** Private operator notes that contain every word, in any order, newest first. The caller has already admitted a reader of those notes. */
export async function searchNotes(db: D1Database, { q, slug, page }: { q: string; slug?: string; page: number }) {
  const from = `FROM request_notes n JOIN requests r ON r.id=n.request_id LEFT JOIN operators o ON o.id=n.operator_id
    WHERE NOT EXISTS(SELECT 1 FROM json_each(?1) word WHERE instr(lower(n.body),lower(word.value))=0) AND (?2 IS NULL OR r.slug=?2)`
  const words = JSON.stringify(q.trim().split(/\s+/u))
  const [items, count] = await db.batch<Record<string, unknown>>([
    db.prepare(`SELECT n.id,n.parent_note_id AS parentNoteId,r.slug,r.title,n.body,${noteAuthor} AS author,n.created_at AS createdAt
      ${from} ORDER BY n.created_at DESC,n.id DESC LIMIT ${size} OFFSET ?3`).bind(words, slug ?? null, (page - 1) * size),
    db.prepare(`SELECT COUNT(*) AS n ${from}`).bind(words, slug ?? null),
  ])
  const total = Number(count.results[0].n)
  return { items: items.results, total, nextPage: page * size < total ? page + 1 : null }
}
