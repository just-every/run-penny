import { createBusinessSettings, type Options } from '../../../../base/modules/business-settings/index.ts'
import { publicLandingConfig } from '@/core/app/extension-config'
import type { PennyRuntime } from '@/core/app/runtime'
import { pennyTrust } from '../agent-door/trust'

export function businessSettings(runtime: PennyRuntime, trust: ReturnType<typeof pennyTrust>, team?: Options['team']) {
  return createBusinessSettings({
    db: runtime.database.binding,
    trust: trust ? { v: 1, issuer: trust.issuer, audience: trust.appOrigin, subject: trust.installationId, keys: trust.publicKeys } : null,
    business: { settings: 1, values: ['display_name'], team: { roles: { admin: 'admin', member: 'member' } } },
    team,
  })
}

export async function linkedCompanyName(runtime: PennyRuntime): Promise<string | undefined> {
  const trust = pennyTrust(runtime)
  // Standalone installations use their own name, including during upgrades from
  // a schema that predates the linked Business settings tables.
  return trust ? await businessSettings(runtime, trust).resolve('display_name', undefined) as string | undefined : undefined
}

export async function companyName(runtime: PennyRuntime, savedName?: string): Promise<string> {
  return await linkedCompanyName(runtime) ?? savedName ?? await runtime.database.binding.prepare(
    'SELECT company_name FROM penny_mail_identity WHERE singleton=1',
  ).first<string>('company_name') ?? publicLandingConfig.ownerName
}
