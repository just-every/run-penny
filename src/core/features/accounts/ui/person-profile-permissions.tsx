import { formatOperatorDate } from '@/core/app/ui/operator-format'
import { OperatorCard } from '@/core/app/ui/operator-primitives'
import { Chip } from '@/core/ui/app/Chip'
import type { PersonProfile, ProfilePermission } from '../person-profile'
import { ProfileRequestLink } from './person-profile-activity'

const permissionSources: Record<ProfilePermission['source'], string> = {
  submission: 'Submission', vote: 'Vote', follow: 'Follow', subscription: 'Subscription',
}

export function PersonProfilePermissions({ profile }: { profile: PersonProfile }) {
  const { addresses, emailMutedAt, permissions, weeklyChoice } = profile
  return <OperatorCard as="section" aria-labelledby="person-email-permissions" className="min-w-0 p-5 sm:p-6">
    <h2 id="person-email-permissions" className="text-lg font-bold">Email permissions</h2>
    <p className="mt-2 text-sm text-penny-muted">{emailMutedAt ? 'All requester email muted' : 'All-email mute is off'}</p>
    <h3 className="mt-4 text-sm font-bold">Addresses</h3>
    {addresses.length ? <ul className="mt-1 divide-y divide-penny-line">
      {addresses.map(address => <li key={address.id} className="flex flex-wrap items-center gap-2 py-2">
        <span className="break-all text-sm">{address.email}</span>
        <Chip tone={address.verifiedAt ? 'moss' : 'muted'}>{address.verifiedAt ? 'Verified' : 'Unverified'}</Chip>
        {address.suppressedAt && <Chip tone="sand">Address suppressed</Chip>}
      </li>)}
    </ul> : <p className="mt-1 text-sm text-penny-muted">No email addresses recorded.</p>}
    <h3 className="mt-4 text-sm font-bold">Permission records</h3>
    {permissions.length ? <ul className="mt-1 divide-y divide-penny-line">
      {permissions.map(permission => <li key={permission.id} className="py-2">
        {permission.request ? <ProfileRequestLink request={permission.request} />
          : <p className="font-semibold">Product updates</p>}
        <p className="break-all text-sm text-penny-muted">{permission.email}</p>
        <p className="mt-1 text-sm text-penny-muted">
          {permission.origin === 'explicit' ? permissionSources[permission.source] : 'Board subscription'} · {formatOperatorDate(permission.grantedAt)}
        </p>
        <div className="mt-2 flex flex-wrap gap-2">
          <Chip tone={permission.revokedAt ? 'muted' : 'moss'}>{permission.revokedAt ? 'Revoked' : 'Granted'}</Chip>
          {permission.suppressedAt && <Chip tone="sand">Permission suppressed</Chip>}
        </div>
      </li>)}
    </ul> : <p className="mt-1 text-sm text-penny-muted">No email permissions recorded.</p>}
    {weeklyChoice && <>
      <h3 className="mt-4 text-sm font-bold">Weekly summary choice</h3>
      <p className="mt-1 break-all text-sm text-penny-muted">{weeklyChoice.email}</p>
      <p className="mt-1 text-sm text-penny-muted">
        {weeklyChoice.subscribed && !weeklyChoice.revokedAt && weeklyChoice.currentEpoch ? 'Subscribed' : 'Inactive'}
      </p>
    </>}
  </OperatorCard>
}
