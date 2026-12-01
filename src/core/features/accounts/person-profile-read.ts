import { evidenceReadSelect, mapEvidenceRead, type EvidenceReadRow } from '../evidence/read-repository'
import { observedTimeOrderSql } from '../evidence/observed-time'
import { nativeProxyPredicate } from '../requests/proxy-votes'
import { supporterTypeSql } from '../requests/request-context-rows'
import { defaultImportanceLabels, voteImportanceSql } from '../requests/vote-importance'
import type { PersonProfile, ProfilePermission, ProfileRequest } from './person-profile'

type Identity = Pick<PersonProfile, 'id' | 'displayName' | 'blockedAt' | 'emailMutedAt'>
type VoteRow = Omit<PersonProfile['votes'][number], 'importanceLabel' | 'proxy'> & {
  importance: number | null
  labels: string | null
  nativeProxy: number
  supporterType: string | null
}
type PermissionRow = Omit<ProfilePermission, 'request'> & {
  requestId: string | null
  requestSlug: string | null
  requestTitle: string | null
}
type CommentRow = Omit<PersonProfile['comments'][number], 'request'> & {
  requestId: string
  requestSlug: string
  requestTitle: string
}
type ProxyEvidenceRow = ProfileRequest & Omit<PersonProfile['proxyEvidence'][number], 'request'>
type WeeklyRow = NonNullable<PersonProfile['weeklyChoice']>

export async function readPersonProfile(db: D1Database, id: string): Promise<PersonProfile | null> {
  const statement = (sql: string) => db.prepare(sql).bind(id)
  // The guarded read facade checks the current operator in this same batch.
  const [people, accounts, addresses, posts, votes, follows, comments, evidence, proxyEvidence, permissions, weeklyChoices] = await db.batch([
    statement(`
      SELECT p.id, p.display_name AS displayName, p.blocked_at AS blockedAt, prefs.muted_at AS emailMutedAt
      FROM requesters p LEFT JOIN requester_notification_preferences prefs ON prefs.requester_id = p.id
      WHERE p.id = ?
    `),
    statement(`
      SELECT a.slug, a.name FROM requester_account_links link JOIN accounts a ON a.id = link.account_id
      WHERE link.requester_id = ? ORDER BY a.name, a.id
    `),
    statement(`
      SELECT id, email, verified_at AS verifiedAt, suppressed_at AS suppressedAt
      FROM requester_addresses WHERE requester_id = ? ORDER BY verified_at IS NULL, created_at, id
    `),
    statement(`
      SELECT id, slug, title, moderation_state AS moderationState FROM requests
      WHERE author_requester_id = ? ORDER BY created_at DESC, id
    `),
    statement(`
      SELECT r.id, r.slug, r.title, ${voteImportanceSql()} AS importance,
        settings.labels_json AS labels, ${nativeProxyPredicate()} AS nativeProxy, ${supporterTypeSql} AS supporterType
      FROM request_votes v JOIN requests r ON r.id = v.request_id
      LEFT JOIN penny_vote_importance_settings settings ON settings.board_id = r.board_id
      WHERE v.requester_id = ? ORDER BY v.created_at DESC, r.id
    `),
    statement(`
      SELECT r.id, r.slug, r.title, COALESCE(f.muted_at, (
        SELECT MIN(m.created_at) FROM request_notification_mutes m
        JOIN request_canonical_roots root ON root.origin_id = m.request_id
        WHERE m.requester_id = f.requester_id AND root.canonical_id = r.id
      )) AS mutedAt
      FROM request_follows f JOIN requests r ON r.id = f.request_id
      WHERE f.requester_id = ? ORDER BY f.created_at DESC, r.id
    `),
    statement(`
      SELECT c.id, c.body, c.moderation_state AS moderationState,
        r.id AS requestId, r.slug AS requestSlug, r.title AS requestTitle
      FROM request_comments c JOIN requests r ON r.id = c.request_id
      WHERE c.requester_id = ? ORDER BY c.created_at DESC, c.id
    `),
    statement(`
      WITH subject(id) AS (VALUES (?)), proxy_sources AS (
        SELECT proxy.evidence_id, MIN(proxy.source_url) AS source_url
        FROM penny_proxy_votes proxy JOIN subject ON subject.id = proxy.requester_id
        WHERE proxy.evidence_id IS NOT NULL
        GROUP BY proxy.evidence_id
      )
      SELECT captured.*, proxy_sources.source_url AS proxySourceUrl
      FROM (
        ${evidenceReadSelect}
        WHERE e.requester_id = (SELECT id FROM subject) OR (
          e.requester_id IS NULL AND EXISTS (SELECT 1 FROM proxy_sources WHERE evidence_id = e.id)
          AND (e.account_id IS NULL OR EXISTS (
            SELECT 1 FROM requester_account_links link
            WHERE link.requester_id = (SELECT id FROM subject) AND link.account_id = e.account_id
          ))
        )
      ) captured LEFT JOIN proxy_sources ON proxy_sources.evidence_id = captured.id
      ORDER BY ${observedTimeOrderSql('captured.observedAt')}, captured.id
    `),
    statement(`
      SELECT r.id, r.slug, r.title, proxy.request_id AS originId, proxy.source, proxy.source_url AS sourceUrl
      FROM penny_proxy_votes proxy
      JOIN request_canonical_roots root ON root.origin_id = proxy.request_id
      JOIN requests r ON r.id = root.canonical_id
      WHERE proxy.requester_id = ? AND proxy.evidence_id IS NULL
      ORDER BY proxy.created_at DESC, proxy.request_id
    `),
    statement(`
      SELECT p.id, a.email, p.source, p.grant_origin AS origin,
        p.granted_at AS grantedAt, p.revoked_at AS revokedAt, p.suppressed_at AS suppressedAt,
        r.id AS requestId, r.slug AS requestSlug, r.title AS requestTitle
      FROM requester_update_permissions p
      JOIN requester_addresses a ON a.id = p.requester_address_id AND a.requester_id = p.requester_id
      LEFT JOIN request_canonical_roots root ON root.origin_id = p.request_id
      LEFT JOIN requests r ON r.id = COALESCE(root.canonical_id, p.request_id)
      WHERE p.requester_id = ? ORDER BY p.granted_at DESC, p.id
    `),
    statement(`
      SELECT a.email, c.subscribed, c.revoked_at AS revokedAt, a.verification_epoch = c.verification_epoch AS currentEpoch
      FROM penny_weekly_choices c
      JOIN requester_addresses a ON a.id = c.address_id AND a.requester_id = c.requester_id
      WHERE c.requester_id = ?
    `),
  ])
  const person = people.results[0] as Identity | undefined
  if (!person) return null
  const weekly = weeklyChoices.results[0] as WeeklyRow | undefined
  return {
    ...person,
    accounts: accounts.results as PersonProfile['accounts'],
    addresses: addresses.results as PersonProfile['addresses'],
    posts: posts.results as PersonProfile['posts'],
    votes: (votes.results as VoteRow[]).map(({ importance, labels, nativeProxy, supporterType, ...request }) => ({
      ...request,
      importanceLabel: importance === null ? null
        : (labels ? JSON.parse(labels) as string[] : defaultImportanceLabels)[importance - 1] ?? String(importance),
      proxy: Boolean(nativeProxy) || supporterType === 'proxy',
    })),
    follows: follows.results as PersonProfile['follows'],
    comments: (comments.results as CommentRow[]).map(({ requestId, requestSlug, requestTitle, ...comment }) => ({
      ...comment, request: { id: requestId, slug: requestSlug, title: requestTitle },
    })),
    evidence: (evidence.results as (EvidenceReadRow & { proxySourceUrl: string | null })[]).map(row => {
      const { id, wording, sourceType, sourceLabel, observedAt, survey, helpScout, browser, discord } = mapEvidenceRead(row)
      return {
        id, wording, sourceType, sourceLabel, observedAt,
        sourceUrl: survey?.responseUrl ?? helpScout?.sourceUrl ?? browser?.pageUrl ?? discord?.jumpUrl ?? row.proxySourceUrl,
      }
    }),
    proxyEvidence: (proxyEvidence.results as ProxyEvidenceRow[]).map(({ originId, source, sourceUrl, ...request }) => ({
      originId, request, source, sourceUrl,
    })),
    permissions: (permissions.results as PermissionRow[]).map(({ requestId, requestSlug, requestTitle, ...permission }) => ({
      ...permission,
      request: requestId !== null && requestSlug !== null && requestTitle !== null
        ? { id: requestId, slug: requestSlug, title: requestTitle } : null,
    })),
    weeklyChoice: weekly ? { ...weekly, subscribed: Boolean(weekly.subscribed), currentEpoch: Boolean(weekly.currentEpoch) } : null,
  }
}
