import { createAgentDoor, operatorAuthPeople } from '../../../../base/modules/agent-door/index.ts'
import type { PennyRuntime } from '../../app/runtime'
import { operatorAuth, authenticateOperator } from '../auth/operator'
import { localCredential, currentScopes } from './credentials'
import { doorErasure } from './custody'
import { pennyTrust } from './trust'
import { billingTools } from './billing-tools'
import { importTools } from './import-tools'
import { peopleTools } from './people-tools'
import { planningTools } from './planning-tools'
import { readTools } from './read-tools'
import { replyTools } from './reply-tools'
import { requestTools } from './request-tools'
import { stopTools } from './stop-tools'
import { STOP_ROUND } from '../notifications/company-stops'
import { companyRelay } from '../notifications/stops'
import { triageTools } from './triage-tools'
import { resources } from './resources'

export const capabilities = ['tools','policy','pause','audit','idempotency','resources'] as const
export const notTools = [
  { clauses: ['CAP-003','CAP-010','CAP-012','CAP-015','WIDGET-004'], reason: 'device' },
  { clauses: ['CAP-016','CAP-017','INT-005','INT-006','DELIV-002'], reason: 'connector' },
  { clauses: ['DATA-001','IMP-001','MIG-001'], reason: 'import-door' },
  { clauses: ['OWN-001'], reason: 'installation' },
] as const
/** What the owner's own agent may do with a key from /agents/keys. `work` names only changes that stay inside the
 * company: publishing, status updates, questions, merges, votes and Help Scout drafts can reach customers or the public
 * portal, and without a company policy nothing would hold them for a yes. Taking a stop only ever holds letters, and a
 * join changes nothing until the owner says yes. */
const ownKeys = {
  look: ['workspace:read', 'evidence:read', 'decisions:read', 'views:read', 'audit:read', 'requests:read', 'stops:read'],
  work: ['evidence:write', 'requests:write', 'triage:write', 'notes:write', 'tags:write', 'cases:write', 'accounts:write', 'decisions:write', 'hierarchy:write', 'views:write', 'stops:write', 'people:write'],
}
export function pennyAgentDoor(runtime: PennyRuntime) {
  const trust = pennyTrust(runtime)
  return createAgentDoor({ seed: 'penny', name: 'Penny', specialist: 'feedback-triager', version: '0.2.2', db: runtime.database.binding, origin: runtime.configuration.appOrigin!, trust, capabilities, resources,
    instructions: 'A new installation needs a public board from penny.boards.create. Find new board posts with penny.search unreviewed=true and approve each with penny.moderation.decide. Before any public step read wouldEmail in penny.requests.get: it names who would be emailed and who would not. To take a public post down, use penny.moderation.decide with verdict rejected. To ask the customer for a missing detail, use penny.requests.ask. Record email and sales notes with penny.evidence.capture, then link them to the request they support. Join duplicates with penny.requests.merge. penny.search entity=requests sort=votes shows votes, accounts and revenue behind each request. Link evidenceIds to a bet with penny.evidence.update before penny.decisions.commit. When the work is live, use penny.requests.set_status, then read penny.requests.deliveries. penny.requests.askers then names everyone who asked, whether Penny tells them, and whom to write to from your own tool. Use penny.triage.queue for assigned work and penny.cases.list for private cases. With evidence:read and workspace:read, set reportedCharges=true for open cases and queue totals, then trace each case with penny.evidence.by_case. Reports establish no payment, revenue or obligation. Responses in penny.cases.update stay private. For a support ticket, capture the customer’s words with supportCase, link a request and attach the customer with penny.votes.record_proxy. After shipping, penny.replies.list by public slug shows every ticket to answer in its own tool and who has been told. Record each accepted answer with penny.cases.update respond and updateId. For Help Scout, penny.replies.draft prepares or verifies an unsent reply. Edit in Help Scout and use revise to confirm the saved text. To move from another product follow docs/CANNY-MIGRATION.md or docs/USERVOICE-MIGRATION.md: prepare and check the saved files, then the owner applies them on Data. Afterwards publish its public requests with penny.moderation.publish_imported. Penny cannot email imported voters: after each status update read penny.requests.waiting, tell them from the company’s own tool and note who was told. ' + STOP_ROUND('penny', Boolean(companyRelay(runtime))),
    people: operatorAuthPeople({ db: runtime.database.binding, session: async request => {
      const session = await operatorAuth(runtime).getSession(request)
      if (session) await authenticateOperator(runtime, request)
      return session
    }, provenNow: request => operatorAuth(runtime).provenWhereMailReaches!(request),
    // Who came in by the installation claim or `rer signin` reads and pauses, but decides only after showing who they are.
    ...(trust ? { provesPerson: (request: Request) => operatorAuth(runtime).provesPerson!(request) } : {}) }),
    ownKeys, imports: { setting: runtime.bindings.RER_IMPORT_DOOR },
    ...doorErasure(runtime.database.binding, runtime.configuration.authSecret),
    localCredentials: request => localCredential(runtime, request), currentScopes: principal => currentScopes(runtime, principal),
    tools: [...billingTools, ...readTools(runtime), ...triageTools, ...requestTools(runtime), ...importTools, ...replyTools(runtime), ...planningTools, ...stopTools, ...peopleTools(runtime)], notTools: notTools.map(item => ({ clauses: [...item.clauses], reason: item.reason })),
  })
}
