import { createBusinessSettings, type Options } from '../../../../base/modules/business-settings/index.ts'
import { publicLandingConfig } from '@/core/app/extension-config'
import type { PennyRuntime } from '@/core/app/runtime'
import { pennyTrust } from '../agent-door/trust'

export function businessSettings(runtime: PennyRuntime, team?: Options['team']) {
  const trust = pennyTrust(runtime)
  return createBusinessSettings({
    db: runtime.database.binding,
    trust: trust ? { v: 1, issuer: trust.issuer, audience: trust.appOrigin, subject: trust.installationId, keys: trust.publicKeys } : null,
    business: { settings: 1, values: ['display_name'], team: { roles: { admin: 'admin', member: 'member' } } },
    team,
  })
}

export async function companyName(runtime: PennyRuntime, savedName?: string): Promise<string> {
  const name = savedName ?? await runtime.database.binding.prepare(
    'SELECT company_name FROM penny_mail_identity WHERE singleton=1',
  ).first<string>('company_name')
  // Base's display_name is a validated string. The setup name is the local default.
  return await businessSettings(runtime).resolve('display_name', name ?? publicLandingConfig.ownerName) as string
}
