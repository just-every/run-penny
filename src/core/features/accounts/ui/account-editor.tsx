import { Field, LoopForm, controlClass, useLoopOptions } from '@/core/app/ui/loop-form'
import type { OperatorAccountDetail } from '@/core/shared/api/operator'
import { recurringRevenueDollars } from '@/core/shared/money'
import { disclosureSummaryClass, fieldLabelClass } from '@/core/ui/app/classes'

function recurringCents(data: FormData, field: string, label: string) {
  const value = String(data.get(field) ?? '')
  if (!value) return null
  const [dollars, cents = ''] = value.split('.')
  const amount = Number(dollars + cents.padEnd(2, '0'))
  if (!Number.isSafeInteger(amount)) throw new Error(`${label} is too large.`)
  return amount
}

function RecurringRevenueField({ name, label, cents }: { name: string; label: string; cents?: number | null }) {
  return <label className={fieldLabelClass}>{label}
    <input name={name} inputMode="decimal" pattern="[0-9]+([.][0-9]{1,2})?"
      defaultValue={cents == null ? '' : recurringRevenueDollars(cents)} className={controlClass} />
  </label>
}

export function AccountEditor({ account, onSaved }: { account?: OperatorAccountDetail; onSaved: () => void }) {
  const options = useLoopOptions()
  return <details className="group mt-6">
    <summary className={disclosureSummaryClass}>{account ? 'Edit private account context' : 'Create account'}</summary>
    <div className="mt-3 max-w-3xl">
      <LoopForm title={account ? 'Edit account' : 'New account'} action={account ? `/api/operator/accounts/${account.id}` : '/api/operator/accounts'}
        method={account ? 'PATCH' : 'POST'} submit={account ? 'Save account' : 'Create account'} reset={!account} onSaved={onSaved}
        transform={data => ({
          name: data.get('name'),
          internalOwnerId: data.get('internalOwnerId'),
          revenueCents: data.get('revenueDollars') ? Math.round(Number(data.get('revenueDollars')) * 100) : null,
          arrCents: recurringCents(data, 'arrDollars', 'Annual recurring revenue'),
          mrrCents: recurringCents(data, 'mrrDollars', 'Monthly recurring revenue'),
          renewalDate: data.get('renewalDate') || null,
          health: data.get('health') || null,
        })}>
        <Field name="name" label="Account name" value={account?.name} required />
        <Field name="internalOwnerId" label="Internal owner" value={account?.owner?.id} choices={options.kind === 'ready' ? options.data.operators : []} required />
        <div className="grid gap-3 sm:grid-cols-2">
          <RecurringRevenueField name="arrDollars" label="Annual recurring revenue (USD, optional)" cents={account?.arrCents} />
          <RecurringRevenueField name="mrrDollars" label="Monthly recurring revenue (USD, optional)" cents={account?.mrrCents} />
          <label className={fieldLabelClass}>Revenue in USD (optional)
            <input name="revenueDollars" type="number" min="0" step="0.01"
              defaultValue={account?.revenueCents == null ? '' : (account.revenueCents / 100).toFixed(2)} className={controlClass} />
          </label>
          <Field name="renewalDate" label="Renewal date (optional)" type="date" value={account?.renewalDate} />
        </div>
        <Field name="health" label="Health (optional)" value={account?.health} />
        <p className="text-sm text-penny-muted">These fields remain private to operators.</p>
      </LoopForm>
    </div>
  </details>
}
