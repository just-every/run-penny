import { OperatorDetailBack, OperatorPageHeader } from '@/core/app/ui/operator-page-header'
import { OperatorCard } from '@/core/app/ui/operator-primitives'
import { useOperatorResource } from '@/core/app/ui/operator-resource'
import { OperatorResourceFailure, OperatorResourceLoading, OperatorResourceNotFound, OperatorSessionExpired } from '@/core/app/ui/operator-resource-state'
import { recordHref } from '@/core/features/workspace/search-repository'
import { WorkspaceLink } from '@/core/features/workspace/ui/workspace-link'
import { textLinkClass } from '@/core/ui/app/classes'
import { requesterProfileResource, type PersonProfile } from '../person-profile'

export function PersonProfilePage({ id }: { id: string }) {
  const [profile, retry] = useOperatorResource<PersonProfile>(requesterProfileResource(id))
  return <>
    <OperatorDetailBack to="/app/customers">All accounts</OperatorDetailBack>
    {profile.kind === 'loading' && <OperatorResourceLoading label="Loading customer profile…" />}
    {profile.kind === 'session_expired' && <OperatorSessionExpired />}
    {profile.kind === 'not_found' && <OperatorResourceNotFound title="Customer profile not found">Check the address or search for the customer in the workspace.</OperatorResourceNotFound>}
    {profile.kind === 'error' && <OperatorResourceFailure title="Could not load the customer profile." status={profile.status} message={profile.message} onRetry={retry} />}
    {profile.kind === 'ready' && <>
      <OperatorPageHeader eyebrow="Customer profile" title={profile.data.displayName} />
      <OperatorCard className="mt-6 p-5">
        <h2 className="text-lg font-bold">Posts</h2>
        {profile.data.posts.length ? <ul className="mt-3 divide-y divide-penny-line">
          {profile.data.posts.map(post => <li key={post.id}>
            <WorkspaceLink className={`${textLinkClass} inline-flex min-h-11 items-center break-words`} href={recordHref('requests', post.id, post.slug)}>{post.title}</WorkspaceLink>
          </li>)}
        </ul> : <p className="mt-3 text-sm text-penny-muted">No posts recorded.</p>}
      </OperatorCard>
    </>}
  </>
}
