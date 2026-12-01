import { createUlid } from '@/core/shared/ulid'
import { z } from 'zod'
import type { Hono } from 'hono'
import type { OperatorMutationEnvironment } from '@/core/app/operator-mutations'
import type { PennyRuntime } from '@/core/app/runtime'
import seed from '../../../../seed.json'
import { integrationOperator } from '../integrations/destinations'
import { sessionGuard } from '../integrations/keys'
import { NativeError } from '../auth/native-tokens'
import { parseInput } from '../auth/native-routes'
import { readMultipart } from '../requests/mutation-boundaries'
import { brandAssetResponse, brandAssetUrl, discardBrandUploads, pendingBrandUploads, readBrandAsset, storeBrandAssets } from './branding-assets'
import { brandAssetId } from './branding-images'
import { brandingInput } from './branding-input'
import { confirmed } from '../data/runner/inline'
import { brandingSettingsPath, defaultPortalBrand, publicBrandingPath, type PortalBrand } from './portal-brand'

type BrandingRow = {
  companyName: string | null
  description: string | null
  accent: string | null
  websiteUrl: string | null
  theme: PortalBrand['theme'] | null
  showLogo: number | null
  logoId: string | null
  faviconId: string | null
}

async function portalBranding(runtime: PennyRuntime): Promise<PortalBrand> {
  const row = await runtime.database.binding.prepare(`SELECT
    COALESCE(b.company_name,m.company_name) AS companyName, b.description, b.accent, b.show_logo AS showLogo,
    b.website_url AS websiteUrl,b.theme,b.logo_id AS logoId,b.favicon_id AS faviconId
    FROM (SELECT 1 AS singleton) s LEFT JOIN penny_portal_branding b USING(singleton)
    LEFT JOIN penny_mail_identity m USING(singleton)`).first<BrandingRow>()
  return {
    companyName: row?.companyName || defaultPortalBrand.companyName,
    description: row?.description ?? defaultPortalBrand.description,
    accent: row?.accent ?? defaultPortalBrand.accent,
    showLogo: row?.showLogo == null ? defaultPortalBrand.showLogo : Boolean(row.showLogo),
    websiteUrl: row?.websiteUrl ?? null,
    theme: row?.theme ?? defaultPortalBrand.theme,
    logoUrl: row?.logoId ? brandAssetUrl('logo', row.logoId) : null,
    faviconUrl: row?.faviconId ? brandAssetUrl('favicon', row.faviconId) : null,
  }
}

async function readBrandingUpdate(request: Request) {
  if (!request.headers.get('Content-Type')?.startsWith('multipart/form-data;')) {
    return { input: await parseInput(request, brandingInput), logo: null, favicon: null }
  }
  const form = await readMultipart(request, seed.limits.uploadBytesPerRequest, 'branding_form_invalid')
  const settings = form.get('settings'), logo = form.get('logo'), favicon = form.get('favicon')
  const invalid = () => new NativeError('branding_form_invalid', 400, 'Enter a company name, an HTTPS website and a readable accent.')
  if (new Set(form.keys()).size !== [...form.keys()].length || [...form.keys()].some(key => !['settings', 'logo', 'favicon'].includes(key)) ||
      typeof settings !== 'string' || (logo !== null && !(logo instanceof File)) || (favicon !== null && !(favicon instanceof File))) throw invalid()
  try {
    return { input: brandingInput.parse(JSON.parse(settings)), logo, favicon }
  } catch {
    throw invalid()
  }
}

const canEditBranding = (role: string) => role === 'owner' || role === 'admin'
const discardInput = z.object({ ids: z.array(z.string().regex(brandAssetId)).min(1).max(100), confirmPriorWriterStopped: z.literal(true) }).strict()

function brandingGuard(session: Awaited<ReturnType<typeof integrationOperator>>['session']) {
  if (!canEditBranding(session.operator.role)) throw new NativeError('branding_role_required', 403)
  const guard = sessionGuard(session)
  guard.sql += " AND EXISTS(SELECT 1 FROM oa_operators WHERE id=? AND role IN ('owner','admin'))"
  guard.params.push(session.operatorId)
  return guard
}

export function registerBrandingRoutes(app: Hono<OperatorMutationEnvironment>) {
  app.get(publicBrandingPath, async c => c.json(await portalBranding(c.get('runtime')), 200, { 'Cache-Control': 'no-store' }))
  app.get(`${publicBrandingPath}/:kind/:id`, c => brandAssetResponse(c.get('runtime'), c.req.param('kind'), c.req.param('id')))
  app.get(brandingSettingsPath, async c => {
    const runtime = c.get('runtime'), { session } = await integrationOperator(runtime, c.req.raw)
    const canEdit = canEditBranding(session.operator.role)
    const pendingUploads = canEdit ? await pendingBrandUploads(runtime.database.binding) : []
    return c.json({ ...await portalBranding(runtime), owner: session.operator.role === 'owner', canEdit, pendingUploads }, 200, { 'Cache-Control': 'no-store' })
  })
  app.post(`${brandingSettingsPath}/discard-uploads`, async c => {
    const runtime = c.get('runtime'), { session } = await integrationOperator(runtime, c.req.raw)
    const guard = brandingGuard(session)
    const { ids } = await parseInput(c.req.raw, discardInput)
    await confirmed(c, () => discardBrandUploads(runtime, guard, ids))
    return c.body(null, 204)
  })
  app.put(brandingSettingsPath, async c => {
    const runtime = c.get('runtime'), { session, actor } = await integrationOperator(runtime, c.req.raw)
    const guard = brandingGuard(session)

    const { input, logo, favicon } = await readBrandingUpdate(c.req.raw)
    const logoUpload = logo ? await readBrandAsset(logo, 'logo') : null
    const faviconUpload = favicon ? await readBrandAsset(favicon, 'favicon') : null
    const uploads = [logoUpload, faviconUpload].filter(upload => upload !== null)
    const db = runtime.database.binding, now = new Date()
    await confirmed(c, () => storeBrandAssets(runtime, guard, uploads, [
      db.prepare(`INSERT INTO penny_portal_branding
        (singleton,description,accent,show_logo,updated_at,company_name,website_url,theme,logo_id,favicon_id)
        VALUES(1,?,?,?,?,?,?,COALESCE(?,'light'),?,?) ON CONFLICT(singleton) DO UPDATE SET
        description=excluded.description,accent=excluded.accent,show_logo=excluded.show_logo,updated_at=excluded.updated_at,
        company_name=COALESCE(excluded.company_name,company_name),
        website_url=CASE WHEN ? THEN excluded.website_url ELSE website_url END,
        theme=COALESCE(?,theme),logo_id=COALESCE(excluded.logo_id,logo_id),favicon_id=COALESCE(excluded.favicon_id,favicon_id)`)
        .bind(input.description, input.accent, Number(input.showLogo), now.getTime(), input.companyName ?? null,
          input.websiteUrl ?? null, input.theme ?? null, logoUpload?.id ?? null, faviconUpload?.id ?? null,
          Number(input.websiteUrl !== undefined), input.theme ?? null),
      db.prepare(`INSERT INTO audit_entries(id,actor_type,actor_id,action,entity_type,entity_id,occurred_at,created_at,updated_at)
        VALUES(?,'operator',?,'portal.branding_replaced','settings','branding',?,?,?)`)
        .bind(createUlid(), actor.id, now.toISOString(), now.toISOString(), now.toISOString()),
    ]))
    return c.json({ saved: true })
  })
}
