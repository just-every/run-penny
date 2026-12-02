import type { PennyRuntime } from '../../app/runtime'
import { authConfig, operatorAuth } from '../auth/operator'
import { businessSettings } from '../settings/company-name'

export function pennyBusiness(runtime: PennyRuntime) {
  // A Business sync can change the name and invite staff in the same write.
  // The mail sender reads the committed name after the sync.
  const team = operatorAuth(runtime, authConfig(runtime, 'your workspace')).businessTeam
  return businessSettings(runtime, team)
}
