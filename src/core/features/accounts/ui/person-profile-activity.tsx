import { useId, type ReactNode } from 'react'
import { formatObservedAt, sourceLabel } from '@/core/app/ui/operator-format'
import { OperatorCard } from '@/core/app/ui/operator-primitives'
import { recordHref } from '@/core/features/workspace/search-repository'
import { WorkspaceLink } from '@/core/features/workspace/ui/workspace-link'
import { Chip } from '@/core/ui/app/Chip'
import { textLinkClass } from '@/core/ui/app/classes'
import type { PersonProfile, ProfileRequest } from '../person-profile'

export const profileLinkClass = `${textLinkClass} inline-flex min-h-11 max-w-full items-center [overflow-wrap:anywhere]`

export function ProfileSection({ title, empty, children }: {
  title: string
  empty: string
  children: ReactNode[]
}) {
  const headingId = useId()
  return <OperatorCard as="section" aria-labelledby={headingId} className="min-w-0 p-5 sm:p-6">
    <h2 id={headingId} className="text-lg font-bold">{title}</h2>
    {children.length ? <ul className="mt-2 divide-y divide-penny-line">{children}</ul>
      : <p className="mt-3 text-sm text-penny-muted">{empty}</p>}
  </OperatorCard>
}

export function ProfileRequestLink({ request, commentId }: { request: ProfileRequest; commentId?: string }) {
  const requestHref = recordHref('requests', request.id, request.slug)
  const href = commentId ? `${requestHref.split('#')[0]}#comment-${encodeURIComponent(commentId)}` : requestHref
  return <WorkspaceLink href={href} className={profileLinkClass}>{request.title}</WorkspaceLink>
}

function OriginalSourceLink({ url }: { url: string | null }) {
  if (!url || !/^https?:\/\//i.test(url)) return null
  return <a href={url} className={profileLinkClass} target="_blank" rel="noreferrer">Open original source</a>
}

export function PersonProfileActivity({ profile }: { profile: PersonProfile }) {
  return <>
    <ProfileSection title="Posts" empty="No posts recorded.">
      {profile.posts.map(post => <li key={post.id} className="flex flex-wrap items-center gap-x-3">
        <ProfileRequestLink request={post} />
        <Chip tone="muted">{post.moderationState.replaceAll('_', ' ')}</Chip>
      </li>)}
    </ProfileSection>
    <ProfileSection title="Votes" empty="No votes recorded.">
      {profile.votes.map(vote => <li key={vote.id} className="flex flex-wrap items-center gap-x-3">
        <ProfileRequestLink request={vote} />
        {vote.importanceLabel && <span className="break-words text-sm text-penny-muted">{vote.importanceLabel}</span>}
        {vote.proxy && <Chip tone="sand">Proxy vote</Chip>}
      </li>)}
    </ProfileSection>
    <ProfileSection title="Follows" empty="No followed requests.">
      {profile.follows.map(follow => <li key={follow.id} className="flex flex-wrap items-center gap-x-3">
        <ProfileRequestLink request={follow} />
        {follow.mutedAt && <Chip tone="muted">Request email muted</Chip>}
      </li>)}
    </ProfileSection>
    <ProfileSection title="Comments" empty="No comments recorded.">
      {profile.comments.map(comment => <li key={comment.id} className="pb-3">
        <div className="flex flex-wrap items-center gap-x-3">
          <ProfileRequestLink request={comment.request} commentId={comment.id} />
          <Chip tone="muted">{comment.moderationState.replaceAll('_', ' ')}</Chip>
        </div>
        <p className="break-words whitespace-pre-wrap">{comment.body}</p>
      </li>)}
    </ProfileSection>
    <ProfileSection title="Captured evidence" empty="No evidence is attributed to this customer.">
      {[...profile.evidence.map(item => <li key={item.id} className="py-3">
        <p className="break-words text-sm text-penny-muted">{sourceLabel(item.sourceType, item.sourceLabel)} · <time dateTime={item.observedAt}>{formatObservedAt(item.observedAt)}</time></p>
        <p className="mt-1 break-words whitespace-pre-wrap">{item.wording || 'Screenshot capture'}</p>
        <div className="flex flex-wrap gap-x-4">
          <WorkspaceLink href={recordHref('evidence', item.id, '')} className={profileLinkClass}>View evidence</WorkspaceLink>
          <OriginalSourceLink url={item.sourceUrl} />
        </div>
      </li>), ...profile.proxyEvidence.map(item => <li key={`proxy-${item.originId}`} className="py-3">
        <p className="text-sm text-penny-muted">Proxy vote source</p>
        <p className="mt-1 break-words whitespace-pre-wrap">{item.source}</p>
        <div className="flex flex-wrap gap-x-4">
          <ProfileRequestLink request={item.request} />
          <OriginalSourceLink url={item.sourceUrl} />
        </div>
      </li>)]}
    </ProfileSection>
  </>
}
