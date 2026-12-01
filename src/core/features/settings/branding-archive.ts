import type { Row } from '../data/archive'
import { NativeError } from '../auth/native-tokens'
import { brandingInput } from './branding-input'
import { brandAssetId, brandImageTypes, type BrandAssetKind } from './branding-images'

export function validateBrandingArchive(data: Record<string, Row[]>) {
  const invalid = () => { throw new NativeError('invalid_branding_archive', 400) }
  const assets = new Map(data.penny_portal_brand_assets.map(row => [row.id, row.kind]))
  for (const row of data.penny_portal_brand_assets) {
    const { id, kind, storage_key, content_type, byte_size, sha256 } = row
    if (typeof id !== 'string' || !brandAssetId.test(id) || storage_key !== `portal-brand/${id}` ||
        (kind !== 'logo' && kind !== 'favicon') || typeof content_type !== 'string' || !brandImageTypes[kind].includes(content_type) ||
        typeof byte_size !== 'number' || !Number.isSafeInteger(byte_size) || byte_size <= 0 ||
        typeof sha256 !== 'string' || !/^[a-f0-9]{64}$/.test(sha256)) invalid()
  }
  function checkAsset(id: Row[string], kind: BrandAssetKind) {
    if (id !== null && assets.get(id) !== kind) invalid()
  }
  for (const row of data.penny_portal_branding) {
    const appearance = {
      description: row.description, accent: row.accent, showLogo: row.show_logo === 1,
      companyName: row.company_name ?? undefined, websiteUrl: row.website_url, theme: row.theme,
    }
    if (!brandingInput.safeParse(appearance).success || (row.show_logo !== 0 && row.show_logo !== 1)) invalid()
    checkAsset(row.logo_id, 'logo')
    checkAsset(row.favicon_id, 'favicon')
  }
}
