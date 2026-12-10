import { withFirstRun, type FirstRunContent } from '@runeditrun/rer/modules/first-run'
import { z } from 'zod'
import branding from '@/branding.json'
import manifest from '@/first-run.json'
import type { AppBindings } from '@/core/shared/bindings'
import { createUlid } from '@/core/shared/ulid'
import { installationIdentityInput } from '../settings/mail-identity'
import { workspaceClockInput } from '../settings/workspace-clock'

const { content, contentNameAssumed } = manifest as { content?: FirstRunContent; contentNameAssumed?: boolean }
const companyInput = z.object({
  name: z.string().trim().min(1).max(160).optional(),
  address: z.string().trim().min(1).max(2000).optional(),
  about: z.string().trim().min(1).max(500).optional(),
  timeZone: z.string().optional(),
  offers: z.array(z.object({ name: z.string().trim().min(1).max(160) })).max(50).default([]),
})
const action = 'installation.company_content_applied'

export async function applyFirstContent(env: AppBindings, input: FirstRunContent): Promise<void> {
  const company = companyInput.parse(input)
  const identity = installationIdentityInput.safeParse({
    companyName: company.name,
    postalAddress: env.MAIL_PHYSICAL_ADDRESS || company.address || '',
  })
  // The time zone is the owner's: record it only when the company supplied one, so the
  // console still asks the owner to confirm it otherwise (OPS-008), never a silent UTC.
  const timezone = env.WORKSPACE_TIMEZONE || company.timeZone
  const clock = timezone ? workspaceClockInput.parse({ timezone, quietEnabled: true, quietStart: 20, quietEnd: 8 }) : null
  const db = env.DB
  const now = new Date()
  const time = now.toISOString()
  const auditId = createUlid()
  // A native restore or local rer import can precede first-run completion.
  const initial = `EXISTS (SELECT 1 FROM oa_operators WHERE role='owner' AND status='active')
    AND NOT EXISTS (SELECT 1 FROM oa_first_run)
    AND NOT EXISTS (SELECT 1 FROM audit_entries WHERE action='${action}')
    AND NOT EXISTS (SELECT 1 FROM data_operations WHERE kind='restore' AND status='complete')
    AND NOT EXISTS (SELECT 1 FROM rer_portability_jobs WHERE kind='import' AND phase='complete')`
  const products = company.offers.map(({ name }) => ({ id: createUlid(), name }))

  await db.batch([
    db.prepare(`INSERT INTO penny_workspace_clock
      (singleton,timezone,quiet_enabled,quiet_start,quiet_end,confirmed_at,updated_at)
      SELECT 1,?,?,?,?,?,? WHERE ? IS NOT NULL AND ${initial}
      ON CONFLICT(singleton) DO NOTHING`)
      .bind(clock?.timezone ?? null, Number(clock?.quietEnabled ?? true), clock?.quietStart ?? 20, clock?.quietEnd ?? 8, time, time, clock?.timezone ?? null),
    db.prepare(`INSERT INTO penny_mail_identity (singleton,company_name,postal_address,updated_at)
      SELECT 1,?,?,? WHERE ?=1 AND ${initial} ON CONFLICT(singleton) DO NOTHING`)
      .bind(identity.data?.companyName ?? null, identity.data?.postalAddress ?? null, time, Number(identity.success)),
    db.prepare(`INSERT INTO penny_portal_branding (singleton,description,accent,show_logo,updated_at)
      SELECT 1,?,?,?,? WHERE ? IS NOT NULL AND ${initial} ON CONFLICT(singleton) DO NOTHING`)
      .bind(company.about ?? null, branding.accent, Number(branding.logo === 'penny-mark'), now.getTime(), company.about ?? null),
    db.prepare(`INSERT INTO boards (id,slug,name,visibility,position,created_at,updated_at)
      SELECT ?,'product-feedback','Product feedback','public',0,?,?
      WHERE ${initial} AND NOT EXISTS (SELECT 1 FROM boards)`).bind(createUlid(), time, time),
    db.prepare(`INSERT INTO penny_products (id,name,created_at,updated_at)
      SELECT json_extract(value,'$.id'),json_extract(value,'$.name'),?,? FROM json_each(?)
      WHERE ${initial} AND NOT EXISTS (SELECT 1 FROM penny_products)`).bind(time, time, JSON.stringify(products)),
    db.prepare(`INSERT INTO audit_entries (id,actor_type,action,entity_type,occurred_at,created_at,updated_at)
      SELECT ?,'system',?,'settings',?,?,? WHERE ${initial}`).bind(auditId, action, time, time, time),
    db.prepare(`INSERT INTO oa_first_run (singleton,completed_by,completed_at)
      SELECT 1,id,? FROM oa_operators WHERE role='owner' AND status='active'
        AND ? IS NOT NULL AND EXISTS (SELECT 1 FROM audit_entries WHERE id=?)
      ORDER BY created_at,id LIMIT 1 ON CONFLICT(singleton) DO NOTHING`).bind(now.getTime(), clock?.timezone ?? null, auditId),
  ])
}

const initializer = withFirstRun({ async fetch(_request: Request, _env: AppBindings) {} }, {
  content: contentNameAssumed && content ? { ...content, name: undefined } : content,
  apply: applyFirstContent,
})
let claimed = false
let caughtUp = false

/** Before 0.2.14 company content completed first run only with a postal address, so an owner whose company
 * supplied its name and time zone but no address still met Finish setup. Complete those once: the content was
 * applied and the clock holds the supplied time zone. Customer mail keeps waiting for the address (NOTIFY-014). */
export async function completeSuppliedFirstRun(env: AppBindings, timezone: string | undefined): Promise<void> {
  if (!timezone) return
  await env.DB.prepare(`INSERT INTO oa_first_run (singleton,completed_by,completed_at)
    SELECT 1,id,? FROM oa_operators WHERE role='owner' AND status='active'
      AND EXISTS (SELECT 1 FROM audit_entries WHERE action='${action}')
      AND EXISTS (SELECT 1 FROM penny_workspace_clock WHERE singleton=1 AND timezone=? AND confirmed_at IS NOT NULL)
      AND NOT EXISTS (SELECT 1 FROM data_operations WHERE kind='restore' AND status='complete')
      AND NOT EXISTS (SELECT 1 FROM rer_portability_jobs WHERE kind='import' AND phase='complete')
    ORDER BY created_at,id LIMIT 1 ON CONFLICT(singleton) DO NOTHING`).bind(Date.now(), timezone).run()
}

/** Setup's local readiness probe runs before the native owner claim. Wait for that claim
 * so the product writes and native first-run completion can commit in one batch. */
export async function initializeCompany(request: Request, env: AppBindings): Promise<void> {
  if (!content || env.RER_DEMO === '1') return
  if (!claimed) {
    claimed = await env.DB.prepare("SELECT 1 FROM oa_operators WHERE role='owner' AND status='active' LIMIT 1").first() !== null
    if (!claimed) return
  }
  await initializer.fetch(request, env)
  if (!caughtUp) { await completeSuppliedFirstRun(env, env.WORKSPACE_TIMEZONE || companyInput.safeParse(content).data?.timeZone); caughtUp = true }
}
