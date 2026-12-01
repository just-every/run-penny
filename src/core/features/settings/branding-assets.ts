import seed from '../../../../seed.json'
import type { PennyRuntime } from '@/core/app/runtime'
import { NativeError } from '../auth/native-tokens'
import { guardedDatabase, type AuthorityGuard } from '../integrations/guarded-database'
import { brandAssetId, brandImageTypes, matchesBrandImage, type BrandAssetKind } from './branding-images'
import { staticBrandSvg } from './branding-svg'
import { publicBrandingPath } from './portal-brand'

const svgType = 'image/svg+xml'
export const brandAssetUrl = (kind: BrandAssetKind, id: string) => `${publicBrandingPath}/${kind}/${id}`

export async function readBrandAsset(file: File, kind: BrandAssetKind) {
  const type = file.type === 'image/vnd.microsoft.icon' || (!file.type && /\.ico$/i.test(file.name)) ? 'image/x-icon' : file.type
  const label = kind === 'logo' ? 'Logo' : 'Favicon'
  if (file.size > seed.limits.uploadBytesPerFile) throw new NativeError('brand_asset_too_large', 413, `${label} exceeds the upload limit.`)
  const invalid = () => new NativeError('brand_asset_invalid', 400, kind === 'logo'
    ? 'Choose a square PNG, JPEG, WebP or static SVG logo.'
    : 'Choose an ICO, PNG or static SVG favicon.')
  if (!file.size || !brandImageTypes[kind].includes(type)) throw invalid()

  let bytes = await file.arrayBuffer()
  if (type === svgType) {
    try {
      const source = new TextDecoder('utf-8', { fatal: true }).decode(bytes)
      bytes = new TextEncoder().encode(staticBrandSvg(source, kind === 'logo')).buffer
    } catch {
      throw invalid()
    }
    if (bytes.byteLength > seed.limits.uploadBytesPerFile) throw new NativeError('brand_asset_too_large', 413, `${label} exceeds the upload limit.`)
  } else if (!matchesBrandImage(type, bytes, kind === 'logo')) throw invalid()

  const id = crypto.randomUUID()
  const hash = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)), byte => byte.toString(16).padStart(2, '0')).join('')
  return { id, kind, key: `portal-brand/${id}`, type, bytes, hash }
}

type Upload = Awaited<ReturnType<typeof readBrandAsset>>

export async function pendingBrandUploads(db: D1Database) {
  const { results } = await db.prepare("SELECT id FROM penny_portal_brand_assets WHERE state IN ('writing','discarding') ORDER BY id LIMIT 100").all<{ id: string }>()
  return results.map(row => row.id)
}

/** A failed reserve or publish can have committed even if the Worker received
 * an error. Claim discards in D1 first so a delayed publish cannot select them. */
async function finishBrandDiscards(runtime: PennyRuntime, ids: string) {
  const db = runtime.database.binding
  const { results } = await db.prepare("SELECT id,storage_key FROM penny_portal_brand_assets WHERE state='discarding' AND id IN (SELECT value FROM json_each(?))").bind(ids)
    .all<{ id: string; storage_key: string }>()
  for (const { id, storage_key } of results) {
    await runtime.blobs.delete(storage_key)
    await db.prepare("DELETE FROM penny_portal_brand_assets WHERE id=? AND state='discarding'").bind(id).run()
  }
}

export async function discardBrandUploads(runtime: PennyRuntime, guard: AuthorityGuard, uploadIds: string[]) {
  const ids = JSON.stringify(uploadIds)
  const db = guardedDatabase(runtime.database.binding, guard)
  await db.prepare("UPDATE penny_portal_brand_assets SET state='discarding' WHERE id IN (SELECT value FROM json_each(?)) AND state='writing'").bind(ids).run()
  await finishBrandDiscards(runtime, ids)
}

export async function storeBrandAssets(runtime: PennyRuntime, guard: AuthorityGuard, uploads: Upload[], commit: D1PreparedStatement[]) {
  const db = runtime.database.binding
  const guarded = guardedDatabase(db, guard)
  if (!uploads.length) {
    await guarded.batch(commit)
    return
  }
  const ids = JSON.stringify(uploads.map(upload => upload.id))
  try {
    await guarded.batch(uploads.map(upload => db.prepare(`INSERT INTO penny_portal_brand_assets
      (id,kind,storage_key,content_type,byte_size,sha256,state) VALUES(?,?,?,?,?,?,'writing')`)
      .bind(upload.id, upload.kind, upload.key, upload.type, upload.bytes.byteLength, upload.hash)))
    for (const upload of uploads) await runtime.blobs.put(upload.key, upload.bytes, upload.type)
    await guardedDatabase(db, {
      sql: `${guard.sql} AND (SELECT COUNT(*) FROM penny_portal_brand_assets WHERE id IN (SELECT value FROM json_each(?)) AND state='writing')=?`,
      params: [...guard.params, ids, uploads.length],
    }).batch([
      db.prepare("UPDATE penny_portal_brand_assets SET state='published' WHERE id IN (SELECT value FROM json_each(?))").bind(ids),
      ...commit,
    ])
  } catch (error) {
    await db.prepare("UPDATE penny_portal_brand_assets SET state='discarding' WHERE id IN (SELECT value FROM json_each(?)) AND state='writing'").bind(ids).run()
    await finishBrandDiscards(runtime, ids)
    throw error
  }
}

export async function brandAssetResponse(runtime: PennyRuntime, kind: string, id: string) {
  const notFound = () => new Response(null, { status: 404 })
  if ((kind !== 'logo' && kind !== 'favicon') || !brandAssetId.test(id)) return notFound()
  const row = await runtime.database.binding.prepare(`SELECT storage_key,content_type FROM penny_portal_brand_assets
    WHERE id=? AND kind=? AND state='published'`).bind(id, kind).first<{ storage_key: string; content_type: string }>()
  if (!row || !brandImageTypes[kind].includes(row.content_type)) return notFound()
  const object = await runtime.blobs.get(row.storage_key)
  if (!object) return notFound()
  return new Response(object.body, { headers: {
    'Content-Type': row.content_type,
    'Content-Disposition': 'inline',
    'Content-Length': String(object.size),
    'Cache-Control': 'public, max-age=31536000, immutable',
    'X-Content-Type-Options': 'nosniff',
    'Content-Security-Policy': "default-src 'none'; sandbox",
  } })
}
