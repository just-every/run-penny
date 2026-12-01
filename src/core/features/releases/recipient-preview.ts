import { z } from 'zod'
import { MutationError } from '@/core/app/operator-mutations'
import { digest } from '../auth/native-tokens'
import { postalAddressRecorded } from '../notifications/captured-contacts'
import { recipientSelection } from './recipients'

export const releasePublishInput = z.object({ capturedRecipientPreview: z.string().regex(/^[a-f0-9]{64}$/).optional() }).strict()

const draftMappings = 'SELECT request_id FROM release_draft_mappings WHERE release_id=r.id'

/** Include the context in the comparison so a newly eligible request needs a new review. */
export const capturedAudienceSql = `SELECT json_group_array(json_array(requester_id,address_id,request_id,email)) FROM (
 SELECT c.requester_id,c.address_id,c.request_id,a.email FROM (${recipientSelection(draftMappings,'SELECT 1 WHERE r.notify_subscribers=1',true)}) c
 JOIN requester_addresses a ON a.id=c.address_id WHERE c.captured=1 ORDER BY c.requester_id,c.address_id,c.request_id
)`

const postalAddressRequired = 'Record a business postal address in Settings before emailing captured contacts.'
export const previewChanged = 'The release or its captured recipients changed. Review the recipients and try again.'

type AudienceEntry = [requesterId: string, addressId: string, requestId: string, email: string]
export interface CapturedRecipientPreview {
 available: boolean
 reason: string | null
 emails: string[]
 token: string | null
}

async function readCapturedRecipientPreview(db:D1Database,slug:string){
 const preview=await db.prepare(`SELECT v.id AS versionId,v.updated_at AS revision,${postalAddressRecorded} AS available,
  CASE WHEN ${postalAddressRecorded} THEN (${capturedAudienceSql}) ELSE '[]' END AS audience
  FROM releases r JOIN release_versions v ON v.id=r.current_version_id WHERE r.slug=? AND r.state='draft'`)
  .bind(slug).first<PreviewRow>()
 if(!preview)throw new MutationError(404,'Release draft not found.')
 return preview
}

interface PreviewRow {versionId:string;revision:string;available:number;audience:string}
const tokenFor = (preview:PreviewRow) => digest(JSON.stringify([preview.versionId,preview.revision,preview.audience]))

export async function capturedRecipientPreview(db:D1Database,slug:string):Promise<CapturedRecipientPreview>{
 const preview=await readCapturedRecipientPreview(db,slug)
 const emails=[...new Set((JSON.parse(preview.audience) as AudienceEntry[]).map(([, , , email])=>email))].sort()
 return {available:Boolean(preview.available),reason:preview.available?null:postalAddressRequired,emails,token:preview.available?await tokenFor(preview):null}
}

export async function confirmCapturedRecipientPreview(db:D1Database,slug:string,token:string){
 const preview=await readCapturedRecipientPreview(db,slug)
 if(!preview.available)throw new MutationError(422,postalAddressRequired)
 if(token!==await tokenFor(preview))throw new MutationError(409,previewChanged)
 return preview
}
