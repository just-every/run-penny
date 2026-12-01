import type { PennyRuntime } from '@/core/app/runtime'
import { integrationOperator } from '../integrations/destinations'
import { guardedDatabase } from '../integrations/guarded-database'
import { sessionGuard } from '../integrations/keys'
import { NativeError } from './native-tokens'

export async function ownerMutation(runtime: PennyRuntime, request: Request) {
 const { actor, session } = await integrationOperator(runtime, request)
 if (session.operator.role !== 'owner') throw new NativeError('owner_required', 403)
 const guard = sessionGuard(session)
 guard.sql += " AND EXISTS(SELECT 1 FROM oa_operators WHERE id=? AND role='owner')"
 guard.params.push(session.operatorId)
 return { actor, db: guardedDatabase(runtime.database.binding, guard) }
}
