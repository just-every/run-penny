import { digest, NativeError } from '../auth/native-tokens'
import { batchAudit } from './bulk-state'
import { evidenceBatchIntent, evidenceBatchSelection, evidenceBatchState, selectionFromJson } from './evidence-batch-state'
import type { EvidenceBatchInput, EvidenceBatchPreview, EvidenceBatchResult, EvidenceBatchUndo } from './evidence-batch-types'

export async function previewEvidenceBatch(db: D1Database, actor: string, input: EvidenceBatchInput): Promise<EvidenceBatchPreview> {
  const id = crypto.randomUUID(), { sql, params } = evidenceBatchSelection(input)
  const selection = (await db.prepare(sql).bind(...params).first<string>('selection'))!
  const items = selectionFromJson(selection).map(([id, tag, assign]) => ({ id, canTag: Boolean(tag), canAssign: Boolean(assign) }))
  const revision = `${await evidenceBatchIntent(id, actor, input)}.${await digest(selection)}`
  return { id, revision, items }
}

export async function applyEvidenceBatch(db: D1Database, actor: string, input: EvidenceBatchInput & Pick<EvidenceBatchPreview, 'id' | 'revision'>): Promise<EvidenceBatchResult> {
  const { id, revision } = input
  const stale = new NativeError('evidence_batch_preview_changed', 409, 'The selection or its available actions changed. Preview the batch again.')
  const [intent, state] = revision.split('.')
  // A retry must match the original actor, selection and actions even after
  // applying the batch has changed the evidence used for the preview.
  if (intent !== await evidenceBatchIntent(id, actor, input)) throw stale
  const previous = () => db.prepare('SELECT id,selected,eligible,changed FROM penny_evidence_batches WHERE id=? AND actor_id=? AND revision=? AND held=0').bind(id, actor, revision).first<EvidenceBatchResult>()
  const existing = await previous()
  if (existing) return existing

  const { sql, params } = evidenceBatchSelection(input)
  const selection = (await db.prepare(sql).bind(...params).first<string>('selection'))!
  if (state !== await digest(selection)) throw await previous() ?? stale
  const rows = selectionFromJson(selection)
  const eligible = rows.filter(([, tag, assign]) => tag || assign).length
  if (!eligible) throw new NativeError('evidence_batch_no_eligible_items', 409, 'No selected evidence is eligible for these actions.')

  const changes = rows.flatMap(([evidenceId, canTag, canAssign, state]) => {
    if (!state) return []
    const tagAdded = Number(canTag && state.tagAt === null)
    const ownerChanged = Number(canAssign && (state.owner?.id ?? null) !== input.operatorId)
    return tagAdded || ownerChanged ? [{ evidenceId, tagAdded, ownerChanged, state }] : []
  })
  const result = { id, selected: rows.length, eligible, changed: changes.length }
  const guard = crypto.randomUUID(), now = new Date().toISOString()
  try {
    await db.batch([
      // D1 runs the native session guard and this preview comparison in the same
      // transaction as the changes. Missing and newly eligible rows stay fenced.
      db.prepare(`INSERT INTO penny_ownership_guards(id,allowed) VALUES (?,(${sql})=? AND NOT EXISTS(SELECT 1 FROM penny_evidence_batches WHERE id=?))`).bind(guard, ...params, selection, id),
      db.prepare('INSERT INTO penny_evidence_batches(id,actor_id,revision,selected,eligible,changed,tag_id,created_at) VALUES(?,?,?,?,?,?,?,?)')
        .bind(id, actor, revision, result.selected, eligible, result.changed, input.tagId ?? null, now),
      db.prepare(`INSERT INTO penny_evidence_batch_items(batch_id,evidence_id,tag_added,owner_changed,before_json)
        SELECT ?,value->>'$.evidenceId',value->>'$.tagAdded',value->>'$.ownerChanged',value->'$.state' FROM json_each(?)`)
        .bind(id, JSON.stringify(changes)),
      db.prepare('INSERT INTO evidence_tag_assignments(evidence_id,tag_id,created_at) SELECT evidence_id,?,? FROM penny_evidence_batch_items WHERE batch_id=? AND tag_added=1')
        .bind(input.tagId ?? null, now, id),
      db.prepare(`INSERT INTO penny_evidence_owners(evidence_id,operator_id,updated_at)
        SELECT evidence_id,?,? FROM penny_evidence_batch_items WHERE batch_id=? AND owner_changed=1
        ON CONFLICT(evidence_id) DO UPDATE SET operator_id=excluded.operator_id,updated_at=excluded.updated_at`)
        .bind(input.operatorId ?? null, now, id),
      db.prepare(`UPDATE penny_evidence_batch_items AS i SET after_json=(
        SELECT ${evidenceBatchState} FROM evidence_items e CROSS JOIN (SELECT ? AS tag_id) choice WHERE e.id=i.evidence_id
      ) WHERE batch_id=?`).bind(input.tagId ?? null, id),
      batchAudit(db, actor, id, 'triage.batch_applied', JSON.stringify({ selected: result.selected, eligible, changed: result.changed }), now, 'evidence_batch'),
      db.prepare('DELETE FROM penny_ownership_guards WHERE id=?').bind(guard),
    ])
  } catch (error) {
    if (String(error).includes('penny_ownership_admitted')) {
      const replay = await previous()
      if (replay) return replay
      throw stale
    }
    throw error
  }
  return result
}

export async function undoEvidenceBatch(db: D1Database, actor: string, id: string): Promise<EvidenceBatchUndo> {
  const summarize = async () => {
    const batch = await db.prepare('SELECT held,restored,changed FROM penny_evidence_batches WHERE id=?')
      .bind(id).first<{ held: number; restored: number | null; changed: number }>()
    if (!batch) throw new NativeError('batch_not_found', 404)
    if (batch.held) throw new NativeError('restored_batch_held', 409)
    return batch.restored === null ? null : { id, restored: batch.restored, skipped: batch.changed - batch.restored }
  }
  const previous = await summarize()
  if (previous) return previous
  const guard = crypto.randomUUID(), now = new Date().toISOString()
  try {
    await db.batch([
      db.prepare('INSERT INTO penny_ownership_guards(id,allowed) VALUES (?,EXISTS(SELECT 1 FROM penny_evidence_batches WHERE id=? AND held=0 AND undone_at IS NULL))').bind(guard, id),
      db.prepare(`UPDATE penny_evidence_batch_items AS i SET restored=1
        WHERE batch_id=? AND after_json=(
          SELECT ${evidenceBatchState} FROM evidence_items e JOIN penny_evidence_batches choice ON choice.id=i.batch_id WHERE e.id=i.evidence_id
        ) AND (owner_changed=0 OR before_json->>'$.owner.id' IS NULL OR EXISTS(
          SELECT 1 FROM operators p JOIN oa_operators n ON n.email=p.email
          WHERE p.id=i.before_json->>'$.owner.id' AND n.status='active'
        ))`).bind(id),
      db.prepare(`DELETE FROM evidence_tag_assignments WHERE tag_id=(SELECT tag_id FROM penny_evidence_batches WHERE id=?)
        AND evidence_id IN(SELECT evidence_id FROM penny_evidence_batch_items WHERE batch_id=? AND restored=1 AND tag_added=1)`).bind(id, id),
      db.prepare(`DELETE FROM penny_evidence_owners WHERE evidence_id IN(
        SELECT evidence_id FROM penny_evidence_batch_items WHERE batch_id=? AND restored=1 AND owner_changed=1
      )`).bind(id),
      db.prepare(`INSERT INTO penny_evidence_owners(evidence_id,operator_id,updated_at)
        SELECT evidence_id,before_json->>'$.owner.id',before_json->>'$.owner.updatedAt' FROM penny_evidence_batch_items
        WHERE batch_id=? AND restored=1 AND owner_changed=1 AND json_type(before_json,'$.owner')='object'`).bind(id),
      db.prepare(`UPDATE penny_evidence_batches SET undone_at=?,restored=(
        SELECT count(*) FROM penny_evidence_batch_items WHERE batch_id=? AND restored=1
      ) WHERE id=?`).bind(now, id, id),
      batchAudit(db, actor, id, 'triage.batch_undone', '{}', now, 'evidence_batch'),
      db.prepare('DELETE FROM penny_ownership_guards WHERE id=?').bind(guard),
    ])
  } catch (error) {
    if (!String(error).includes('penny_ownership_admitted')) throw error
  }
  const summary = await summarize()
  if (!summary) throw new NativeError('batch_changed', 409)
  return summary
}
