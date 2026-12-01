import type { DatabaseConnection } from '@/core/platform/database'
import type { BlobStore } from '@/core/platform/blobs'
import { imageType } from '@/core/platform/image-type'
import { NativeError } from '../auth/native-tokens'
import { validateRequestAttachment } from './attachment-service'
import { fileDigest, finishAttachment, putReservedAttachment, type UploadRecord } from './attachment-upload'
import type { RequesterReference } from './lifecycle-types'
import { moderationHold, moderationState, publicRequesterName } from './moderation-policy'
import { ownRequestAdmission, requesterWrite } from './write-admission'

export async function readInitialAttachment(file: File, blobs: BlobStore) {
  validateRequestAttachment(file)
  const image = file.type.startsWith('image/')
  if (image && imageType(new Uint8Array(await file.slice(0, 12).arrayBuffer())) !== file.type) {
    throw new NativeError('attachment_invalid', 400)
  }
  return { file, blobs, image, hash: await fileDigest(await file.arrayBuffer()) }
}
export type InitialAttachment = Awaited<ReturnType<typeof readInitialAttachment>>

export function initialUploadRecord(id: string, attachment: InitialAttachment, now: string): UploadRecord {
  return { id, request_id: id, storage_key: `requests/${id}/${id}`, original_filename: attachment.file.name,
    content_type: attachment.file.type, byte_size: attachment.file.size, sha256: attachment.hash, created_at: now, updated_at: now }
}

export function reserveInitialUpload(db: D1Database, upload: UploadRecord) {
  return db.prepare(`INSERT INTO request_attachment_uploads(id,request_id,storage_key,original_filename,content_type,byte_size,sha256,created_at,updated_at,writing)
    VALUES(?,?,?,?,?,?,?,?,?,1)`).bind(upload.id, upload.request_id, upload.storage_key, upload.original_filename, upload.content_type, upload.byte_size, upload.sha256, upload.created_at, upload.updated_at)
}

export async function storeInitialUpload(database: DatabaseConnection, attachment: InitialAttachment, upload: UploadRecord) {
  await putReservedAttachment(database, attachment.blobs, upload, attachment.file)
  try {
    await finishAttachment(database, upload)
  } catch (error) {
    if (!await finishedInitialUpload(database.binding, upload.id)) throw error
  }
}

export function finishedInitialUpload(db: D1Database, id: string) {
  return db.prepare('SELECT id FROM attachments WHERE id=? AND request_id=?').bind(id, id).first()
}

export async function publishCompletedImage(database: DatabaseConnection, identity: RequesterReference, id: string, now: string) {
  const db = database.binding
  const name = publicRequesterName(identity.displayName, identity.verifiedEmail)
  const contentHold = `CASE
    WHEN a.public_state='rejected' THEN 'attachment_rejected'
    WHEN EXISTS(SELECT 1 FROM request_content_submissions s WHERE s.request_id=r.id AND s.is_initial=0) THEN 'edited_during_upload'
    END`
  await requesterWrite(database, identity, [
    db.prepare(`WITH decision AS (
      SELECT ${moderationHold('b', contentHold)} AS reason FROM requests r JOIN boards b ON b.id=r.board_id
      JOIN attachments a ON a.id=r.id AND a.request_id=r.id
      WHERE r.id=? AND r.hold_reason='image_pending' AND r.moderation_state='awaiting_review'
    )
    UPDATE requests SET hold_reason=reason,moderation_state=${moderationState},not_screened=reason IS NULL,
      public_state=CASE WHEN reason IS NULL THEN 'open' ELSE public_state END,
      public_title=CASE WHEN reason IS NULL THEN title END,public_description=CASE WHEN reason IS NULL THEN description END,
      approved_author_name=CASE WHEN reason IS NULL THEN ? END,public_author_display_name=CASE WHEN reason IS NULL THEN ? END,
      published_at=CASE WHEN reason IS NULL THEN ? END,updated_at=?
    FROM decision WHERE requests.id=?`).bind(id, name, name, now, now, id),
    db.prepare(`UPDATE request_content_submissions AS submission SET hold_reason=r.hold_reason, moderation_state=r.moderation_state,
      not_screened=r.not_screened,approved_at=r.published_at,updated_at=r.updated_at FROM requests r
      WHERE changes()=1 AND submission.request_id=r.id AND r.id=? AND submission.is_initial=1`).bind(id),
    db.prepare(`UPDATE attachments SET public_state='published',updated_at=? WHERE id=? AND changes()=1
      AND EXISTS(SELECT 1 FROM requests WHERE id=? AND not_screened=1 AND moderation_state='approved')`).bind(now, id, id),
  ], { sql: ownRequestAdmission, values: [id, identity.requesterId] })
}
