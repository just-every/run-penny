import type { PennyRuntime } from '../../app/runtime'
import { operatorAuth } from '../auth/operator'
import { businessSettings } from '../settings/company-name'

export function pennyBusiness(runtime: PennyRuntime) {
  return businessSettings(runtime, operatorAuth(runtime).businessTeam)
}
