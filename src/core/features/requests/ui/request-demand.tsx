import type { RequestContext } from '../request-context-read'
import {VoteImportanceBreakdown} from './vote-importance-breakdown'
import {Link} from '@tanstack/react-router'
import {dataLabelClass,disclosureSummaryClass,textLinkClass} from '@/core/ui/app/classes'
import type {RequestVoter} from './request-supporters'

export interface RequestDemandContext {
 importanceLabels:readonly string[]
 receipts: RequestContext['receipts']
 demand:{voteCount:number;evidenceCount:number;accountCount:number}
 accounts:{id:string;slug:string;name:string}[]
 votesByAccount:{accountId:string;slug:string;name:string;voteCount:number}[]
 voters:RequestVoter[]
}

// Insert the currency's decimal point without converting an exact total to a float.
function receiptAmount(currency: string, minor: string) {
 const digits = new Intl.NumberFormat('en', { style: 'currency', currency }).resolvedOptions().maximumFractionDigits
 if (!digits) return minor
 const amount = minor.padStart(digits + 1, '0')
 return amount.slice(0, -digits) + '.' + amount.slice(-digits)
}

export function RequestDemand({context}:{context:RequestDemandContext}){
 const votes=new Map(context.votesByAccount.map(account=>[account.accountId,account.voteCount]))
 const unlinked=new Set(context.voters.filter(voter=>!voter.accountId).map(voter=>voter.id)).size
 return <section className="mt-5 border-t border-penny-line pt-5" aria-label="Customer demand">
  <h3 className="font-bold text-penny-ink">Customer demand</h3><a href="/api/operator/votes/export.csv" className={`${textLinkClass} inline-flex min-h-11 items-center text-sm`}>Export individual votes (CSV)</a>
  <dl className="mt-3 grid grid-cols-3 gap-3" aria-label="Demand figures">
   {([['Votes',context.demand.voteCount],['Linked evidence',context.demand.evidenceCount],['Distinct accounts',context.demand.accountCount]] as const).map(([label,value])=><div key={label}><dt className={dataLabelClass}>{label}</dt><dd className="mt-1 text-xl font-bold text-penny-ink tabular-nums">{value}</dd></div>)}
  </dl>
  <p className="mt-3 text-sm leading-6 text-penny-muted">Each person counts once. Accounts include those linked through voters or evidence; each account counts once.</p>
  {context.receipts.length > 0 && <section className="mt-4 rounded-lg bg-penny-paper p-4 text-sm" aria-label="Reported receipts">
   <h4 className="font-bold text-penny-ink">Reported receipts</h4>
   <p className="mt-1 text-penny-muted">Supplied with support evidence. Penny hasn’t verified payment. Each charge counts once per request, separately from ARR.</p>
   <ul className="mt-2 space-y-1 tabular-nums">{context.receipts.map(row => <li key={row.currency}>
    <strong>{row.currency} · {row.chargeCount} {row.chargeCount === 1 ? 'charge' : 'charges'}</strong>
    <div>{receiptAmount(row.currency, row.grossMinor)} gross · {receiptAmount(row.currency, row.refundedMinor)} refunded · {receiptAmount(row.currency, row.netMinor)} net</div>
   </li>)}</ul>
  </section>}
  {context.accounts.length||unlinked?<details className="group mt-3"><summary className={disclosureSummaryClass}>Votes by account</summary><ul className="divide-y divide-penny-line text-sm" aria-label="Votes by account">{context.accounts.map(account=><li key={account.id} className="flex min-h-11 flex-wrap items-center justify-between gap-x-4 gap-y-1 py-2"><Link to="/app/customers/$accountSlug" params={{accountSlug:account.slug}} className={`${textLinkClass} inline-flex min-h-11 min-w-0 items-center break-words`}>{account.name}</Link><span className="text-penny-muted tabular-nums">{votes.get(account.id)??0} {votes.get(account.id)===1?'vote':'votes'}</span></li>)}{unlinked?<li className="flex min-h-11 flex-wrap items-center justify-between gap-3 py-2 text-penny-muted"><span>No linked account</span><span className="tabular-nums">{unlinked} {unlinked===1?'vote':'votes'}</span></li>:null}</ul><p className="mt-2 text-sm leading-6 text-penny-muted">A voter linked to several accounts appears in each account’s breakdown.</p></details>:null}
 <VoteImportanceBreakdown voters={context.voters} labels={context.importanceLabels}/>
 </section>
}
