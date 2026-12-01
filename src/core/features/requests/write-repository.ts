import { redactCaptured, redactionFence } from '../redaction/settings'
import { moderationHold, moderationState, publicRequesterName, type SubmissionModeration } from './moderation-policy'
import { checkImportance,importanceAdmission,importanceStatements } from './vote-importance'
import { requesterCommentAdmission, commentsAllowedAdmission } from '../categories/comment-policy'
import { commentOrigin, commentParentScope, prepareCommentImage, type CommentOptions } from './comment-write'
import {boardConsent,consentScope,grantRequestPermission} from './subscription-consent'
import { requestStatusExpression } from './status-sql'
import { requestSuggestions } from './suggestions'
import { resumeRequestEmailStatement } from '@/core/features/notifications/link-epochs'
import { readRequesterActivity } from './activity-repository'
import { publicRequestPredicate } from './publication-predicate'
import { requesterAdmission, requesterWrite, publishedAdmission, votingAdmission, ownRequestAdmission } from './write-admission'
import { projectContributions, contributionScope } from './contributions'
import { submitNativeRequest } from './native-submission'
import type { DatabaseConnection } from '@/core/platform/database'
import { createRequestId } from './lifecycle-ids'
import type { DuplicateSuggestion, PublicMutationResult, RequestEditInput, RequesterReference, SubmissionInput } from './lifecycle-types'
import { RequestLifecycleError } from './lifecycle-types'

export class RequestWriteRepository {
  private readonly connection: DatabaseConnection

  constructor(connection: DatabaseConnection) {
    this.connection = connection
  }

  async suggest(title: string): Promise<readonly DuplicateSuggestion[]> {
    return requestSuggestions(this.connection.binding,title)
  }

  async submit(identity: RequesterReference, input: SubmissionInput, _now: string): Promise<PublicMutationResult> {
    const addressId = await this.findVerifiedAddress(identity)
    return await submitNativeRequest(this.connection, { id: identity.requesterId, addressId, email: identity.verifiedEmail, displayName: identity.displayName,sessionId:identity.sessionId,verifiedAt:identity.verifiedAt,verificationSessions:identity.verificationSessions,hostEmailHash:identity.hostEmailHash,hostClaimHash:identity.hostClaimHash }, { ...input, proposedSolution: input.proposedSolution ?? undefined, impactStatement: input.impactStatement ?? undefined })
  }

  async vote(identity: RequesterReference, slug: string, emailUpdates: boolean, now: string, subscriptionVersion?:number,importance?:number|null): Promise<void> {
    const request = await this.findVotableRequest(slug)
    if (!request) throw new RequestLifecycleError(404, 'not_found', 'The published request does not exist.')
    if (request.status === 'declined' || request.status === 'shipped') throw new RequestLifecycleError(409, 'voting_closed', 'Voting is closed for this request.')
    await checkImportance(this.connection.binding,request.boardId,importance)
    const priority=importance===undefined?{sql:'1',values:[]}:importanceAdmission(request.boardId,importance)
    const board=await boardConsent(this.connection.binding,request.boardId,subscriptionVersion), consent=consentScope(board)
    const requesterAddressId = emailUpdates?await this.findVerifiedAddress(identity):board.enabled?await this.findVerifiedAddress(identity,true):null
    const statements = [
      this.connection.binding.prepare(`UPDATE penny_proxy_votes SET direct_vote_at=?,updated_at=? WHERE request_id IN (${contributionScope}) AND requester_id=?`).bind(now,now,request.id,identity.requesterId),
      this.connection.binding.prepare(`
        INSERT INTO request_vote_contributions (request_id, requester_id, created_at, updated_at)
        VALUES (?, ?, ?, ?) ON CONFLICT(request_id, requester_id) DO UPDATE SET updated_at = excluded.updated_at
      `).bind(request.id, identity.requesterId, now, now),
    ]
    if (emailUpdates) statements.push(...grantRequestPermission(this.connection.binding,request.id,identity,requesterAddressId!,'vote','explicit',now))
    if(board.enabled)statements.push(...grantRequestPermission(this.connection.binding,request.id,identity,requesterAddressId!,'vote','vote_subscription',now,board))
    await requesterWrite(this.connection,identity,[...statements,...importanceStatements(this.connection,request.id,identity.requesterId,importance,now), ...projectContributions(this.connection, [request.id])],{sql:`${votingAdmission} AND ${consent.sql} AND EXISTS(SELECT 1 FROM requests WHERE id=? AND board_id=?) AND ${priority.sql}`,values:[request.id,request.id,...consent.values,request.id,board.id,...priority.values]})
  }

  async setVoteImportance(identity:RequesterReference,slug:string,importance:number|null,now:string):Promise<void>{
    const request=await this.findVotableRequest(slug)
    if(!request)throw new RequestLifecycleError(404,'not_found','The published request does not exist.')
    await checkImportance(this.connection.binding,request.boardId,importance)
    const priority=importanceAdmission(request.boardId,importance)
    await requesterWrite(this.connection,identity,importanceStatements(this.connection,request.id,identity.requesterId,importance,now),{
      sql:`${publishedAdmission} AND EXISTS(SELECT 1 FROM request_votes WHERE request_id=? AND requester_id=?) AND ${priority.sql}`,
      values:[request.id,request.id,identity.requesterId,...priority.values],
    })
  }

  async removeVote(identity: RequesterReference, slug: string): Promise<void> {
    const request = await this.findPublicRequest(slug)
    if (!request) throw new RequestLifecycleError(404, 'not_found', 'The published request does not exist.')
    await requesterWrite(this.connection,identity,[
      this.connection.binding.prepare(`DELETE FROM request_vote_contributions WHERE request_id IN (${contributionScope}) AND requester_id=?`).bind(request.id,identity.requesterId),
      this.connection.binding.prepare(`UPDATE requester_update_permissions SET revoked_at=?,updated_at=? WHERE request_id IN (${contributionScope}) AND requester_id=? AND grant_origin='vote_subscription' AND revoked_at IS NULL`).bind(new Date().toISOString(),new Date().toISOString(),request.id,identity.requesterId),
      ...projectContributions(this.connection,[request.id]),
    ],{sql:publishedAdmission,values:[request.id]})
  }

  async follow(identity: RequesterReference, slug: string, now: string): Promise<void> {
    const request = await this.findPublicRequest(slug)
    if (!request) throw new RequestLifecycleError(404, 'not_found', 'The published request does not exist.')
    const addressId = await this.findVerifiedAddress(identity)
    await requesterWrite(this.connection,identity,[
      ...grantRequestPermission(this.connection.binding,request.id,identity,addressId,'follow','explicit',now),
      ...projectContributions(this.connection,[request.id]),
    ],{sql:publishedAdmission,values:[request.id]})
  }

  private async followedRequest(identity:RequesterReference,slug:string) {
    // A caller may manage an existing permission even after publication is removed.
    return this.connection.binding.prepare(`SELECT r.id AS id FROM requests r
      JOIN request_canonical_roots root ON root.origin_id=r.id WHERE r.slug=? AND (
      EXISTS(SELECT 1 FROM request_follows f WHERE f.request_id=root.canonical_id AND f.requester_id=?) OR
      EXISTS(SELECT 1 FROM requester_update_permissions p JOIN request_canonical_roots pr ON pr.origin_id=p.request_id
        WHERE pr.canonical_id=root.canonical_id AND p.requester_id=? AND p.revoked_at IS NULL))`)
      .bind(slug,identity.requesterId,identity.requesterId).first<{id:string}>()
  }

  async unfollow(identity: RequesterReference, slug: string): Promise<void> {
    const request = await this.followedRequest(identity,slug)
    if (!request) {await requesterWrite(this.connection,identity,[]);return} // Idempotent, but never a stale identity success.
    const now=new Date().toISOString()
    await requesterWrite(this.connection,identity,[
      this.connection.binding.prepare(`DELETE FROM request_follow_contributions WHERE request_id IN (${contributionScope}) AND requester_id=?`).bind(request.id,identity.requesterId),
      this.connection.binding.prepare(`UPDATE requester_update_permissions SET revoked_at=?,updated_at=? WHERE request_id IN (${contributionScope}) AND requester_id=? AND revoked_at IS NULL`).bind(now,now,request.id,identity.requesterId),
      ...projectContributions(this.connection,[request.id]),
    ])
  }

  async setFollowMute(identity: RequesterReference, slug: string, muted: boolean, now: string): Promise<void> {
    const request = await this.followedRequest(identity,slug)
    if (!request) throw new RequestLifecycleError(404,'not_following','This requester is not following the request.')
    await requesterWrite(this.connection,identity,[
      // Discover every current canonical origin inside the same transaction
      // that clears its mute; a concurrent request merge cannot escape fencing.
      ...(muted?[]:[resumeRequestEmailStatement(this.connection.binding,identity.requesterId,request.id,now)]),
      this.connection.binding.prepare(`UPDATE request_follow_contributions SET muted_at=?,updated_at=? WHERE request_id IN (${contributionScope}) AND requester_id=?`).bind(muted?now:null,now,request.id,identity.requesterId),
      this.connection.binding.prepare(`DELETE FROM request_notification_mutes WHERE requester_id=? AND request_id IN (${contributionScope})`).bind(identity.requesterId,request.id),
      ...projectContributions(this.connection,[request.id]),
    ])
  }

  async comment(identity: RequesterReference, slug: string, body: string, now: string, options:CommentOptions={}): Promise<{ readonly id: string; readonly moderationState: SubmissionModeration }> {
    const request = await this.findVotableRequest(slug)
    if (!request) throw new RequestLifecycleError(404, 'not_found', 'The published request does not exist.')
    if (request.status === 'declined') throw new RequestLifecycleError(409, 'comments_closed', 'Comments are closed for this request.')
    await requesterCommentAdmission(this.connection,slug)
    const db = this.connection.binding, id = createRequestId()
    const parent=await commentParentScope(this.connection.binding,request.id,options.parentId)
    const scope={
      sql:`${publishedAdmission} AND ${commentsAllowedAdmission} AND NOT EXISTS(SELECT 1 FROM requests WHERE id=? AND public_state='declined') AND ${parent.sql}`,
      values:[request.id,request.id,request.id,...parent.values],
    }
    const actor=requesterAdmission(identity)
    const image=await prepareCommentImage(this.connection,request.id,id,now,options,{sql:`${actor.sql} AND ${scope.sql}`,values:[...actor.values,...scope.values]},identity.requesterId)
    const captured = await redactCaptured(db, { body }, ['body'])
    const fence = redactionFence(db, captured.revision)
    const [,,result] = await requesterWrite<{moderationState:SubmissionModeration}>(this.connection, identity, [fence.before, db.prepare(`
      WITH decision AS (SELECT ${moderationHold('b')} AS reason FROM requests r JOIN boards b ON b.id=r.board_id WHERE r.id=?)
      INSERT INTO request_comments (id, request_id, requester_id, body, moderation_state, hold_reason, not_screened,
        public_author_display_name, public_author_kind, published_at, created_at, updated_at, parent_comment_id, origin_request_id)
      SELECT ?,?,?,?,${moderationState},reason,reason IS NULL,CASE WHEN reason IS NULL THEN ? END,'requester',
        CASE WHEN reason IS NULL THEN ? END,?,?,?,${commentOrigin} FROM decision RETURNING moderation_state AS moderationState
    `).bind(request.id, id, request.id, identity.requesterId, captured.input.body,
      publicRequesterName(identity.displayName), now, now, now, options.parentId??null,options.parentId??null,request.id), fence.after, ...image.statements], {
      sql:`${scope.sql} AND ${image.sql}`,
      values:[...scope.values,...image.values],
    })
    return { id, moderationState: result.results[0].moderationState }
  }

  async editOwnRequest(identity: RequesterReference, slug: string, input: RequestEditInput, now: string): Promise<PublicMutationResult> {
    const db = this.connection.binding
    const request = await db.prepare(`
      SELECT id FROM requests WHERE slug=? AND author_requester_id=? AND withdrawn_at IS NULL AND merged_into_request_id IS NULL
    `).bind(slug,identity.requesterId).first<{ id: string }>()
    if (!request) throw new RequestLifecycleError(404, 'not_found', 'The requester-owned request does not exist.')
    const contentId = createRequestId()
    const captured = await redactCaptured(db, { ...input }, ['title','description','proposedSolution','impactStatement'])
    const fence = redactionFence(db, captured.revision)
    const wording = captured.input
    const [,,result] = await requesterWrite<{moderationState:SubmissionModeration}>(this.connection, identity, [
      fence.before,
      db.prepare(`WITH decision AS (
        SELECT ${moderationHold('b',`CASE WHEN NOT (${publicRequestPredicate}) THEN COALESCE(r.hold_reason,'unpublished_original') END`)} AS reason,
          r.public_title,r.public_description,r.proposed_solution,r.impact_statement
        FROM requests r JOIN boards b ON b.id=r.board_id LEFT JOIN requesters author ON author.id=r.author_requester_id WHERE r.id=?
      )
      INSERT INTO request_content_submissions (id,request_id,requester_id,title,description,proposed_solution,impact_statement,
        moderation_state,hold_reason,not_screened,previous_title,previous_description,approved_at,created_at,updated_at)
      SELECT ?,?,?,?,?,CASE WHEN ? THEN ? ELSE proposed_solution END,CASE WHEN ? THEN ? ELSE impact_statement END,
        ${moderationState},reason,reason IS NULL,CASE WHEN reason IS NULL THEN public_title END,
        CASE WHEN reason IS NULL THEN public_description END,CASE WHEN reason IS NULL THEN ? END,?,? FROM decision
      RETURNING moderation_state AS moderationState`).bind(request.id,contentId,request.id,identity.requesterId,
        wording.title,wording.description,Number(wording.proposedSolution!==undefined),wording.proposedSolution??null,
        Number(wording.impactStatement!==undefined),wording.impactStatement??null,now,now,now),
      db.prepare(`UPDATE requests SET title=edit.title,description=edit.description,proposed_solution=edit.proposed_solution,
        impact_statement=edit.impact_statement,
        public_title=CASE WHEN edit.not_screened=1 THEN edit.title ELSE public_title END,
        public_description=CASE WHEN edit.not_screened=1 THEN edit.description ELSE public_description END,
        moderation_state=edit.moderation_state,updated_at=?
        FROM request_content_submissions edit WHERE requests.id=? AND edit.id=?
          AND (requests.published_at IS NULL OR edit.not_screened=1)`).bind(now,request.id,contentId),
      fence.after,
    ], {sql:ownRequestAdmission,values:[request.id,identity.requesterId]})
    return { slug, moderationState: result.results[0].moderationState }
  }

  async editOwnComment(identity: RequesterReference, commentId: string, body: string, now: string): Promise<{ readonly moderationState: SubmissionModeration }> {
    const db = this.connection.binding
    const comment = await db.prepare(`SELECT b.comments_allowed FROM request_comments c JOIN requests r ON r.id=c.request_id
      JOIN boards b ON b.id=r.board_id WHERE c.id=? AND c.requester_id=?`).bind(commentId,identity.requesterId).first<{comments_allowed:number}>()
    if (!comment) throw new RequestLifecycleError(404, 'not_found', 'The requester-owned comment does not exist.')
    if (!comment.comments_allowed) throw new RequestLifecycleError(403, 'comments_disabled', 'Requester comments are disabled on this board.')
    const editId = createRequestId()
    const captured = await redactCaptured(db, { body }, ['body'])
    const fence = redactionFence(db, captured.revision)
    const [,,result] = await requesterWrite<{moderationState:SubmissionModeration}>(this.connection, identity, [
      fence.before,
      db.prepare(`WITH decision AS (
        SELECT c.body, ${moderationHold('b',`CASE WHEN c.moderation_state!='approved' OR c.published_at IS NULL OR c.historical_private=1
          OR NOT (${publicRequestPredicate}) THEN 'unpublished_original' END`)} AS reason
        FROM request_comments c JOIN requests r ON r.id=c.request_id JOIN boards b ON b.id=r.board_id
        LEFT JOIN requesters author ON author.id=r.author_requester_id WHERE c.id=?
      )
      INSERT INTO request_comment_edits (id,comment_id,requester_id,body,moderation_state,hold_reason,not_screened,previous_body,approved_at,created_at,updated_at)
      SELECT ?,?,?,?,${moderationState},reason,reason IS NULL,CASE WHEN reason IS NULL THEN body END,
        CASE WHEN reason IS NULL THEN ? END,?,? FROM decision RETURNING moderation_state AS moderationState
      `).bind(commentId,editId,commentId,identity.requesterId,captured.input.body,now,now,now),
      db.prepare(`UPDATE request_comments SET body=edit.body,edited_at=?,updated_at=? FROM request_comment_edits edit
        WHERE request_comments.id=? AND edit.id=? AND edit.not_screened=1`).bind(now,now,commentId,editId),
      fence.after,
    ], {sql:`EXISTS(SELECT 1 FROM request_comments c JOIN requests r ON r.id=c.request_id JOIN boards b ON b.id=r.board_id
      WHERE c.id=? AND c.requester_id=? AND b.comments_allowed=1)`,values:[commentId,identity.requesterId]})
    return { moderationState: result.results[0].moderationState }
  }

  async withdraw(identity: RequesterReference, slug: string, now: string): Promise<void> {
    const request = await this.connection.binding.prepare(`
      SELECT id FROM requests WHERE slug = ? AND author_requester_id = ? AND withdrawn_at IS NULL LIMIT 1
    `).bind(slug, identity.requesterId).first<{ id: string }>()
    if (!request) throw new RequestLifecycleError(404, 'not_found', 'The requester-owned request does not exist.')
    await requesterWrite(this.connection,identity,[
      this.connection.binding.prepare(`UPDATE requester_update_permissions SET revoked_at=?,updated_at=? WHERE request_id=? AND requester_id=? AND grant_origin='author_subscription' AND revoked_at IS NULL`).bind(now,now,request.id,identity.requesterId),
      this.connection.binding.prepare(`UPDATE requests SET public_state = 'withdrawn', withdrawn_at = ?, updated_at = ? WHERE id = ?`).bind(now, now, request.id),
      // Related evidence can have a different origin. An expired submission
      // reservation may be replaced, so retain the original same-transaction fallback.
      this.connection.binding.prepare(`
        UPDATE evidence_items AS e SET withdrawn_at = ?1, updated_at = ?1
        WHERE e.source_type = 'portal_request' AND (
          e.id IN (SELECT evidence_id FROM request_submission_keys WHERE request_id = ?2)
          OR EXISTS (
            SELECT 1 FROM request_evidence_contributions c JOIN requests r ON r.id = c.request_id
            WHERE c.request_id = ?2 AND c.evidence_id = e.id AND e.requester_id = r.author_requester_id
              AND e.created_at = r.created_at AND c.created_at = e.created_at
              AND NOT EXISTS (SELECT 1 FROM request_submission_keys k WHERE k.request_id = r.id OR k.evidence_id = e.id)
          )
        )
      `).bind(now, request.id),
      ...projectContributions(this.connection,[request.id]),
      this.connection.binding.prepare(`INSERT INTO audit_entries(id,actor_type,actor_id,action,entity_type,entity_id,occurred_at,details_json,created_at,updated_at) VALUES(?,'system',?,'request.withdrawn','request',?,?,'{"actorType":"requester","feature":"portal.withdraw"}',?,?)`).bind(createRequestId(),identity.requesterId,request.id,now,now,now),
    ],{sql:'EXISTS(SELECT 1 FROM requests WHERE id=? AND author_requester_id=? AND withdrawn_at IS NULL)',values:[request.id,identity.requesterId]})
  }

  async appeal(identity: RequesterReference, slug: string, subjectType: 'request' | 'request_edit' | 'comment' | 'comment_edit', subjectId: string, body: string, now: string): Promise<void> {
    const request = await this.connection.binding.prepare(`
      SELECT id FROM requests WHERE slug = ? LIMIT 1
    `).bind(slug).first<{ id: string }>()
    if (!request) throw new RequestLifecycleError(404, 'not_found', 'The appealed subject does not exist.')
    const subjects = {
      request: 'SELECT id, id AS requestId FROM requests WHERE id = ? AND id = ? AND author_requester_id = ? AND moderation_state = \'rejected\'',
      request_edit: 'SELECT id, request_id AS requestId FROM request_content_submissions WHERE id = ? AND request_id = ? AND requester_id = ? AND moderation_state = \'rejected\'',
      comment: 'SELECT id, request_id AS requestId FROM request_comments WHERE id = ? AND ? IN (request_id, origin_request_id) AND requester_id = ? AND moderation_state = \'rejected\'',
      comment_edit: 'SELECT e.id, c.request_id AS requestId FROM request_comment_edits e JOIN request_comments c ON c.id = e.comment_id WHERE e.id = ? AND ? IN (c.request_id, c.origin_request_id) AND e.requester_id = ? AND e.moderation_state = \'rejected\'',
    } as const
    if (!await this.connection.binding.prepare(subjects[subjectType]).bind(subjectId, request.id, identity.requesterId).first()) {
      throw new RequestLifecycleError(404, 'not_found', 'The rejected subject is not owned by this requester on this request.')
    }
    await requesterWrite(this.connection,identity,[this.connection.binding.prepare(`
      INSERT INTO request_moderation_appeals (
        id, subject_type, subject_id, request_id, requester_id, body, state, reviewed_by_operator_id, reviewed_at, created_at, updated_at
      ) SELECT ?, ?, ?, owned.requestId, ?, ?, 'open', NULL, NULL, ?, ? FROM (${subjects[subjectType]}) owned
    `).bind(createRequestId(), subjectType, subjectId, identity.requesterId, body, now, now,subjectId,request.id,identity.requesterId)],{sql:`EXISTS(${subjects[subjectType]})`,values:[subjectId,request.id,identity.requesterId]})
  }

  async requesterActivity(identity: RequesterReference) {
    return readRequesterActivity(this.connection, identity)
  }

  private async findPublicRequest(slug: string): Promise<{ readonly id: string } | null> {
    return this.connection.binding.prepare(`
      SELECT r.id AS id FROM requests r
      INNER JOIN boards b ON b.id = r.board_id
      LEFT JOIN requesters author ON author.id = r.author_requester_id
      WHERE r.slug = ? AND ${publicRequestPredicate}
      LIMIT 1
    `).bind(slug).first<{ id: string }>()
  }

  private async findVerifiedAddress(identity: RequesterReference,allowSuppressed=false): Promise<string> {
    const address = await this.connection.binding.prepare(`
      SELECT id FROM requester_addresses
      WHERE requester_id = ? AND email = ? AND verified_at IS NOT NULL AND (?=1 OR suppressed_at IS NULL)
      LIMIT 1
    `).bind(identity.requesterId, identity.verifiedEmail,Number(allowSuppressed)).first<{ id: string }>()
    if (!address) throw new RequestLifecycleError(403, 'requester_address_unavailable', 'The verified requester address is unavailable.')
    return address.id
  }

  private async findVotableRequest(slug: string): Promise<{ readonly id: string; readonly status: string; readonly boardId:string } | null> {
    return this.connection.binding.prepare(`
      SELECT r.id AS id,r.board_id AS boardId,
        ${requestStatusExpression} AS status
      FROM requests r
      INNER JOIN boards b ON b.id = r.board_id
      LEFT JOIN requesters author ON author.id = r.author_requester_id
      LEFT JOIN roadmap_request_mappings rrm ON rrm.request_id = r.id AND rrm.approved_at IS NOT NULL AND rrm.withdrawn_at IS NULL
      LEFT JOIN roadmap_publications rp ON rp.roadmap_item_id = rrm.roadmap_item_id AND rp.withdrawn_at IS NULL
      LEFT JOIN roadmap_items ri ON ri.id = rp.roadmap_item_id AND ri.status != 'dropped'
      WHERE r.slug = ? AND ${publicRequestPredicate}
      LIMIT 1
    `).bind(slug).first<{ id: string; status: string; boardId:string }>()
  }
}
