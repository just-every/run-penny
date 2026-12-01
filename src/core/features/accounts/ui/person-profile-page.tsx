import { Link, useParams } from '@tanstack/react-router'
import { OperatorDetailBack, OperatorPageHeader } from '@/core/app/ui/operator-page-header'
import { OperatorCard } from '@/core/app/ui/operator-primitives'
import { useOperatorResource } from '@/core/app/ui/operator-resource'
import { OperatorResourceFailure, OperatorResourceLoading, OperatorResourceNotFound, OperatorSessionExpired } from '@/core/app/ui/operator-resource-state'
import { RequesterBlockControl } from '@/core/features/requests/ui/requester-block-control'
import { CustomFieldsEditor } from '@/core/features/settings/ui/custom-fields-editor'
import { requesterProfileResource, type PersonProfile } from '../person-profile'
import { PersonProfileActivity, profileLinkClass } from './person-profile-activity'
import { PersonProfilePermissions } from './person-profile-permissions'

export function PersonProfilePage() {
  const { requesterId } = useParams({ from: '/app/requesters/$requesterId' })
  const [profile, retry] = useOperatorResource<PersonProfile>(requesterProfileResource(requesterId))
  return <>
    <OperatorDetailBack to="/app/customers">All accounts</OperatorDetailBack>
    {profile.kind === 'loading' && <OperatorResourceLoading label="Loading customer profile…" />}
    {profile.kind === 'session_expired' && <OperatorSessionExpired />}
    {profile.kind === 'not_found' && <OperatorResourceNotFound title="Customer profile not found">Check the address or search for the customer in the workspace.</OperatorResourceNotFound>}
    {profile.kind === 'error' && <OperatorResourceFailure title="Could not load the customer profile." status={profile.status} message={profile.message} onRetry={retry} />}
    {profile.kind === 'ready' && <ProfileContent profile={profile.data} onSaved={retry} />}
  </>
}

function ProfileContent({ profile, onSaved }: { profile: PersonProfile; onSaved: () => void }) {
  return <>
    <OperatorPageHeader eyebrow="Customer profile" title={profile.displayName}>{null}</OperatorPageHeader>
    <div className="mt-6 grid min-w-0 gap-6 xl:grid-cols-[minmax(0,1fr)_340px]">
      <div className="min-w-0 space-y-4">
        <PersonProfileActivity profile={profile} />
      </div>
      <aside aria-label="Customer details" className="min-w-0 space-y-4">
        <OperatorCard as="section" aria-labelledby="person-account-context" className="p-5 sm:p-6">
          <h2 id="person-account-context" className="text-lg font-bold">Linked accounts</h2>
          {profile.accounts.length ? <ul className="mt-2 divide-y divide-penny-line">
            {profile.accounts.map(account => <li key={account.slug}>
              <Link to="/app/customers/$accountSlug" params={{ accountSlug: account.slug }} className={profileLinkClass}>{account.name}</Link>
            </li>)}
          </ul> : <p className="mt-2 text-sm text-penny-muted">No linked accounts.</p>}
          <CustomFieldsEditor entityType="requester" entityId={profile.id} />
          <RequesterBlockControl requester={profile} onSaved={onSaved} />
        </OperatorCard>
        <PersonProfilePermissions profile={profile} />
      </aside>
    </div>
  </>
}
