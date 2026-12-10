import type { PennyRuntime } from '@/core/app/runtime'
import { createUlid } from '@/core/shared/ulid'
import { customerMail } from './mail'
import { returnLinkDomain } from './return-link-address'
import { digest, NativeError, opaqueToken, takeRateLimit } from './native-tokens'
import { bindPendingRequesterActions, replayPendingRequesterAction } from '@/core/features/requests/pending-actions'

/** Where Penny cannot email customers (hosted mail reaches only the owner, or mail is off), a customer posts with a
 * return link instead of a verified address: Penny opens a requester session for the display name they give, keeps its
 * key in their browser and shows it on screen as a link back to their feedback. Nothing is mailed to anyone. Where
 * Penny can email customers, they verify by email as before and this door is closed.
 *
 * The requester's address is a placeholder in the reserved `.invalid` domain (RFC 2606), which no mail can reach. It is
 * recorded as suppressed, Penny's own "never mail this address" mark, so follows, email updates and every notification
 * leave it out. It counts as verified only in the sense the session proves: the holder of the key is this requester.
 * Posts wait for an operator's review before anything is public, as every customer post does. */
const keyLifetime = 365 * 86400000

export function returnLinksAvailable(runtime: PennyRuntime): boolean { return customerMail(runtime) !== 'ready' }

export async function openReturnLinkRequester(runtime: PennyRuntime, displayName: string, ip: string, pendingToken?: string): Promise<{ token: string; displayName: string; rejectedPendingActions: number }> {
  if (!returnLinksAvailable(runtime)) throw new NativeError('not_found', 404)
  const db = runtime.database.binding, now = new Date().toISOString()
  await takeRateLimit(db, 'identity_ip', ip, 10, 60000)
  await takeRateLimit(db, 'return_link_ip', ip, 5, 3600000)
  const requesterId = createUlid(), addressId = createUlid(), email = `${requesterId.toLowerCase()}@${returnLinkDomain}`
  const token = opaqueToken(), expires = new Date(Date.now() + keyLifetime).toISOString()
  await db.batch([
    db.prepare('INSERT INTO requesters(id,display_name,created_at,updated_at) VALUES(?,?,?,?)').bind(requesterId, displayName, now, now),
    db.prepare('INSERT INTO requester_addresses(id,requester_id,email,verified_at,suppressed_at,created_at,updated_at) VALUES(?,?,?,?,?,?,?)').bind(addressId, requesterId, email, now, now, now, now),
    db.prepare('INSERT INTO native_requester_sessions(id,requester_id,address_id,token_hash,expires_at,last_used_at,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?)').bind(createUlid(), requesterId, addressId, await digest(token), expires, now, now, now),
  ])
  let rejectedPendingActions = 0
  if (pendingToken) {
    // A vote, follow or comment held before the visitor had a session is applied as them now, as email verification does.
    const emailHash = await digest(`${pendingToken}:${email}`)
    if (await bindPendingRequesterActions(runtime.database, pendingToken, emailHash, now) === 'bound') {
      const identity = { requesterId, displayName, verifiedEmail: email, addressId }
      let result
      do { result = await replayPendingRequesterAction(runtime.database, identity, await digest(pendingToken), emailHash, now); if (result.state === 'rejected') rejectedPendingActions++ } while (result.state !== 'not_requested')
    }
  }
  return { token, displayName, rejectedPendingActions }
}
