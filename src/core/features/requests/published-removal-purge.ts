/** Keep the request ID for evidence links and immutable release custody. */
export function purgeRequestContent(db: D1Database, id: string, now: string): D1PreparedStatement[] {
  const comments = 'SELECT id FROM request_comments WHERE request_id=?'
  return [
    db.prepare(`UPDATE penny_integration_events SET comment_id=NULL,held=1 WHERE comment_id IN (${comments})`).bind(id),
    db.prepare(`UPDATE penny_integration_events SET status_id=NULL,held=1 WHERE status_id IN (SELECT id FROM request_status_updates WHERE request_id=?)`).bind(id),
    db.prepare(`DELETE FROM request_merge_comment_transfers WHERE comment_id IN (${comments})`).bind(id),
    db.prepare(`DELETE FROM request_comment_edits WHERE comment_id IN (${comments})`).bind(id),
    db.prepare('DELETE FROM request_comments WHERE request_id=?').bind(id),
    db.prepare('DELETE FROM request_status_updates WHERE request_id=?').bind(id),
    db.prepare('DELETE FROM request_content_submissions WHERE request_id=?').bind(id),
    db.prepare('DELETE FROM request_moderation_appeals WHERE request_id=?').bind(id),
    db.prepare('DELETE FROM request_vote_contributions WHERE request_id=?').bind(id),
    db.prepare('DELETE FROM request_follow_contributions WHERE request_id=?').bind(id),
    db.prepare('DELETE FROM request_votes WHERE request_id=?').bind(id),
    db.prepare('DELETE FROM request_follows WHERE request_id=?').bind(id),
    db.prepare('DELETE FROM requester_update_permissions WHERE request_id=?').bind(id),
    db.prepare("UPDATE notification_events SET body='' WHERE request_id=?").bind(id),
    db.prepare("UPDATE attachments SET public_state='operator_only',updated_at=? WHERE request_id=? AND public_state='published'").bind(now, id),
    db.prepare(`UPDATE requests SET title='Deleted request',description='',proposed_solution=NULL,impact_statement=NULL,
      public_title=NULL,public_description=NULL,public_author_display_name=NULL,approved_author_name=NULL,declined_reason=NULL,
      author_requester_id=NULL,public_state='unpublished',internal_status_id=NULL,public_eta=NULL,
      removal_reason=NULL,removed_publication_at=NULL,permanently_deleted_at=?,updated_at=? WHERE id=?`).bind(now, now, id),
  ]
}
