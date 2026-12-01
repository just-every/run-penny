import { defaultImportanceLabels } from './vote-importance'
import type { DatabaseConnection } from '@/core/platform/database'
import { MutationError } from '@/core/app/operator-mutations'
import { counts, emptyCounts, requestDeliverySql, requestVersionCounts, requestVersionDeliverySql, type DeliveryCounts, type RequestVersionDeliveryRow } from '../releases/counts'
import { requestActions, requestAvailabilitySql, type RequestActions, type RequestAvailabilityRow } from './operator-availability'
import { requestContextRowsSql, type RequestContextRowName } from './request-context-rows'

interface RevenueTotal {
  // A sum can exceed the safe integer range for individual account amounts.
  cents: string | null
  accountCount: number
}

export type RequestContext = Record<RequestContextRowName, Record<string, unknown>[]> & {
  statusDetails: Pick<RequestAvailabilityRow,'status'|'statusSource'|'publicEta'|'internalStatusId'|'internalStatusName'>
  requestId: string
  importanceLabels:readonly string[]
  boardId:string
  boardSlug:string
  categoryId:string|null
  actions: RequestActions
  statusVersions: ReturnType<typeof requestVersionCounts>
  deliveryCounts: DeliveryCounts
  demand: {voteCount:number;evidenceCount:number;accountCount:number}
  recurringRevenue: {arr: RevenueTotal; mrr: RevenueTotal}
}

function addRevenue(total: RevenueTotal, cents: number | null) {
  if (cents === null) return
  total.cents = String(BigInt(total.cents ?? '0') + BigInt(cents))
  total.accountCount += 1
}

function groupByRequest<T extends { requestId: string }>(rows: T[]) {
  const grouped = new Map<string, T[]>()
  for (const row of rows) {
    let group = grouped.get(row.requestId)
    if (!group) { group = []; grouped.set(row.requestId, group) }
    group.push(row)
  }
  return grouped
}

/** Read one visible list page in one D1 roundtrip. Missing slugs are omitted. */
export async function requestContexts(database: DatabaseConnection, slugs: string[]): Promise<Record<string, RequestContext>> {
  const selected = [...new Set(slugs)]
  if (selected.length === 0) return {}
  if (selected.length > 50) throw new MutationError(400, 'Request context is limited to one page of 50 requests.')
  const db = database.binding
  const placeholders = selected.map(() => '?').join(',')
  const requestIdsSql = `SELECT id FROM requests WHERE slug IN (${placeholders})`
  const rowQueries = Object.entries(requestContextRowsSql(requestIdsSql)) as [RequestContextRowName, string][]
  const settings=await db.prepare('SELECT board_id,labels_json FROM penny_vote_importance_settings WHERE board_id IN(SELECT board_id FROM requests WHERE slug IN ('+placeholders+'))').bind(...selected).all<{board_id:string;labels_json:string}>()
  const importanceLabels=new Map(settings.results.map(row=>[row.board_id,JSON.parse(row.labels_json) as string[]]))
  const results = await db.batch<Record<string, unknown>>([
    db.prepare(`${requestAvailabilitySql} WHERE r.slug IN (${placeholders})`).bind(...selected),
    ...rowQueries.map(([, sql]) => db.prepare(sql).bind(...selected)),
    db.prepare(requestVersionDeliverySql(requestIdsSql)).bind(...selected),
    db.prepare(requestDeliverySql(requestIdsSql)).bind(...selected),
    db.prepare(`SELECT r.id AS requestId,COUNT(DISTINCT l.evidence_id) AS evidenceCount
      FROM requests r LEFT JOIN request_evidence_links l ON l.request_id=r.id
      WHERE r.slug IN (${placeholders}) GROUP BY r.id`).bind(...selected),
  ])
  const requests = results[0].results as unknown as RequestAvailabilityRow[]
  const contextsById = new Map<string, RequestContext>()
  for (const request of requests) {
    contextsById.set(request.id, {
      requestId: request.id,importanceLabels:importanceLabels.get(request.boardId)??defaultImportanceLabels,boardId:request.boardId,boardSlug:request.boardSlug,categoryId:request.categoryId, statusDetails:{status:request.status,statusSource:request.statusSource,publicEta:request.publicEta,internalStatusId:request.internalStatusId,internalStatusName:request.internalStatusName}, actions: requestActions(request),
      statusVersions: [], deliveryCounts: emptyCounts(),
      demand:{voteCount:0,evidenceCount:0,accountCount:0},
      recurringRevenue: { arr: { cents: null, accountCount: 0 }, mrr: { cents: null, accountCount: 0 } },
      voters: [], accounts: [], notes: [], comments: [], edits: [], attachments: [],
      commentEdits: [], appeals: [], uploads: [], votesByAccount: [], tags: [],
    })
  }
  rowQueries.forEach(([name], index) => {
    for (const { contextRequestId, ...row } of results[index + 1].results) {
      const context = contextsById.get(contextRequestId as string)
      if (!context) continue
      if (name === 'accounts') {
        const { arrCents, mrrCents, ...account } = row
        addRevenue(context.recurringRevenue.arr, arrCents as number | null)
        addRevenue(context.recurringRevenue.mrr, mrrCents as number | null)
        context.accounts.push(account)
      } else {
        context[name].push(row)
      }
    }
  })
  const versionRows = results[rowQueries.length + 1].results as unknown as RequestVersionDeliveryRow[]
  const deliveryRows = results[rowQueries.length + 2].results as unknown as { requestId: string; state: string; n: number }[]
  const versions = groupByRequest(versionRows)
  const deliveries = groupByRequest(deliveryRows)
  const evidenceCounts=new Map(results[rowQueries.length+3].results.map(row=>[row.requestId as string,Number(row.evidenceCount)]))
  for (const [id, context] of contextsById) {
    context.demand={voteCount:new Set(context.voters.map(voter=>voter.id)).size,evidenceCount:evidenceCounts.get(id)??0,accountCount:context.accounts.length}
    context.statusVersions = requestVersionCounts(versions.get(id) ?? [])
    context.deliveryCounts = counts(deliveries.get(id) ?? [])
    for (const version of context.statusVersions) {
      for (const key of Object.keys(context.deliveryCounts) as (keyof DeliveryCounts)[]) context.deliveryCounts[key] += version.counts[key]
    }
  }
  return Object.fromEntries(requests.map(request => [request.slug, contextsById.get(request.id)!]))
}
