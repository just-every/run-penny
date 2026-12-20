import { createAgentDoor, operatorAuthPeople } from '../../../../base/modules/agent-door/index.ts'
import type { PennyRuntime } from '../../app/runtime'
import { operatorAuth, authenticateOperator } from '../auth/operator'
import { localCredential, currentScopes } from './credentials'
import { pennyTrust } from './trust'
import { billingTools } from './billing-tools'
import { planningTools } from './planning-tools'
import { readTools } from './read-tools'
import { replyTools } from './reply-tools'
import { requestTools } from './request-tools'
import { triageTools } from './triage-tools'
import { resources } from './resources'

export const capabilities = ['tools','policy','pause','audit','idempotency','resources'] as const
export const notTools = [
  { clauses: ['CAP-003','CAP-010','CAP-012','CAP-015','WIDGET-004'], reason: 'device' },
  { clauses: ['CAP-016','CAP-017','INT-005','INT-006','DELIV-002'], reason: 'connector' },
  { clauses: ['DATA-001','IMP-001','MIG-001'], reason: 'import-door' },
  { clauses: ['OWN-001'], reason: 'installation' },
] as const
export function pennyAgentDoor(runtime: PennyRuntime) {
  return createAgentDoor({ seed: 'penny', name: 'Penny', specialist: 'feedback-triager', version: '0.2.2', db: runtime.database.binding, origin: runtime.configuration.appOrigin!, trust: pennyTrust(runtime), capabilities, resources,
    instructions: 'Use penny.triage.queue for assigned work and penny.cases.list for private cases. With evidence:read and workspace:read, set reportedCharges=true for open cases and queue totals, then trace each case with penny.evidence.by_case. Reports establish no payment, revenue or obligation. Responses in penny.cases.update stay private. Use penny.replies.list by public slug, then penny.replies.draft to prepare or verify an unsent Help Scout reply. Edit in Help Scout and use revise to confirm the saved text.',
    people: operatorAuthPeople({ db: runtime.database.binding, session: async request => {
      const session = await operatorAuth(runtime).getSession(request)
      if (session) await authenticateOperator(runtime, request)
      return session
    } }),
    localCredentials: request => localCredential(runtime, request), currentScopes: principal => currentScopes(runtime, principal),
    tools: [...billingTools, ...readTools, ...triageTools, ...requestTools, ...replyTools(runtime), ...planningTools], notTools: notTools.map(item => ({ clauses: [...item.clauses], reason: item.reason })),
  })
}
