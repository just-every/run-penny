import type { ReleaseReaction, WidgetReleaseEntry, WidgetReleaseNotes } from '@/core/shared/api/widget-releases'
import { NativeError } from '../auth/native-tokens'
import type { RequesterIdentity } from '../auth/requester'
import { publishedReleaseFrom } from './public-read-repository'
import { widgetReleaseAudience } from './widget-audience'

const summary = 'r.slug, rv.title, rv.release_type AS releaseType, rv.publication_date AS publicationDate'
const readFrom = publishedReleaseFrom('LEFT JOIN release_widget_engagement e ON e.release_id=r.id AND e.requester_id=?')

export async function listWidgetReleases(db: D1Database, identity: RequesterIdentity | null): Promise<WidgetReleaseEntry[]> {
  const audience = widgetReleaseAudience(identity)
  const rows = await db.prepare(`SELECT ${summary}, (? IS NOT NULL AND e.seen_at IS NULL) AS unread
    ${readFrom} AND ${audience.sql} ORDER BY rv.publication_date DESC, r.slug ASC`)
    .bind(identity?.requesterId ?? null, identity?.requesterId ?? null, ...audience.values)
    .all<Omit<WidgetReleaseEntry, 'unread'> & { unread: number }>()
  return rows.results.map(row => ({ ...row, unread: Boolean(row.unread) }))
}

export async function widgetReleaseNotes(db: D1Database, identity: RequesterIdentity | null, slug: string): Promise<WidgetReleaseNotes> {
  const audience = widgetReleaseAudience(identity)
  const release = await db.prepare(`SELECT ${summary}, rv.body, rv.setup_url AS setupUrl, e.reaction,
      CASE WHEN r.widget_segment_id IS NULL THEN '/portal/updates/' || r.slug END AS publicUrl
    ${readFrom} AND r.slug=? AND ${audience.sql}`)
    .bind(identity?.requesterId ?? null, slug, ...audience.values).first<WidgetReleaseNotes>()
  if (!release) throw new NativeError('not_found', 404)
  return release
}

export async function markWidgetReleasesSeen(db: D1Database, identity: RequesterIdentity, slugs: string[]) {
  const audience = widgetReleaseAudience(identity)
  await db.prepare(`INSERT INTO release_widget_engagement(requester_id, release_id, seen_at)
    SELECT ?, r.id, strftime('%Y-%m-%dT%H:%M:%fZ','now')
    ${publishedReleaseFrom()} AND r.slug IN (SELECT value FROM json_each(?)) AND ${audience.sql}
    ON CONFLICT(requester_id, release_id) DO UPDATE SET seen_at=excluded.seen_at
      WHERE release_widget_engagement.seen_at IS NULL`)
    .bind(identity.requesterId, JSON.stringify(slugs), ...audience.values).run()
}

export async function reactToWidgetRelease(db: D1Database, identity: RequesterIdentity, slug: string, reaction: ReleaseReaction | null) {
  const audience = widgetReleaseAudience(identity)
  const result = await db.prepare(`INSERT INTO release_widget_engagement(requester_id, release_id, seen_at, reaction)
    SELECT ?, r.id, strftime('%Y-%m-%dT%H:%M:%fZ','now'), ?
    ${publishedReleaseFrom()} AND r.slug=? AND ${audience.sql}
    ON CONFLICT(requester_id, release_id) DO UPDATE SET
      reaction=excluded.reaction, seen_at=COALESCE(release_widget_engagement.seen_at, excluded.seen_at)
    RETURNING reaction`).bind(identity.requesterId, reaction, slug, ...audience.values).first<{ reaction: ReleaseReaction | null }>()
  if (!result) throw new NativeError('not_found', 404)
  return result
}

export async function releaseReactionCounts(db: D1Database, releaseId: string) {
  const rows = await db.prepare(`SELECT reaction, count(*) AS count FROM release_widget_engagement
    WHERE release_id=? AND reaction IS NOT NULL GROUP BY reaction`).bind(releaseId).all<{ reaction: ReleaseReaction; count: number }>()
  return Object.fromEntries(rows.results.map(({ reaction, count }) => [reaction, count]))
}
