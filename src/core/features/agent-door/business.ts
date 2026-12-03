import type { PennyRuntime } from '../../app/runtime'
import { operatorAuth } from '../auth/operator'
import { businessSettings } from '../settings/company-name'
import { pennyTrust } from './trust'

export function pennyBusiness(runtime: PennyRuntime) {
  return businessSettings(runtime, pennyTrust(runtime), operatorAuth(runtime).businessTeam)
}
