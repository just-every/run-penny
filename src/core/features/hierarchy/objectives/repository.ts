import { MutationError } from '@/core/app/operator-mutations'
import { createUlid } from '@/core/shared/ulid'
import { audit } from '../../decisions/write-support'
import { activeOwner, selectableOwners } from '../../ownership/repository'
import type { OwnershipOperator } from '../../ownership/types'
import { keyResults, objectiveKinds, type ObjectiveInput, type ObjectiveLink } from './input'

export interface ObjectiveOption {
 id: string
 name: string
 features: { id: string; name: string }[]
}

interface Target {
 id: string
 name: string
 slug: string
}

interface StoredObjective extends Omit<ObjectiveInput, 'keyResults'> {
 id: string
 ownerName: string
 revision: number
 keyResultsJson: string
}

export interface Objective extends Omit<StoredObjective, 'keyResultsJson'> {
 keyResults: ObjectiveInput['keyResults']
 links: Record<ObjectiveLink['kind'], string[]>
}

export interface ObjectiveCatalog {
 objectives: Objective[]
 owners: OwnershipOperator[]
 targets: Record<ObjectiveLink['kind'], Target[]>
}

const targets = {
 feature: { table: 'penny_features', links: 'penny_objective_features', column: 'feature_id' },
 decision: { table: 'decisions', links: 'penny_objective_decisions', column: 'decision_id' },
 roadmap: { table: 'roadmap_items', links: 'penny_objective_roadmap_items', column: 'roadmap_item_id' },
} as const

interface LinkRow { objectiveId: string; targetId: string }

export async function objectiveOptions(db: D1Database): Promise<ObjectiveOption[]> {
 const [objectives, links] = await db.batch([
  db.prepare('SELECT id,name FROM penny_objectives ORDER BY name,id'),
  db.prepare('SELECT l.objective_id AS objectiveId,f.id,f.name FROM penny_objective_features l JOIN penny_features f ON f.id=l.feature_id ORDER BY f.name,f.id'),
 ])
 const features = new Map<string, ObjectiveOption['features']>()
 for (const {objectiveId, id, name} of links.results as ({objectiveId: string} & ObjectiveOption['features'][number])[]) {
  const group = features.get(objectiveId) ?? []
  group.push({id, name})
  features.set(objectiveId, group)
 }
 return (objectives.results as Pick<ObjectiveOption, 'id' | 'name'>[])
  .map(objective => ({...objective, features: features.get(objective.id) ?? []}))
}

export async function objectiveCatalog(db: D1Database): Promise<ObjectiveCatalog> {
 const [objectives, owners, features, decisions, roadmap, ...linked] = await db.batch([
  db.prepare(`SELECT o.id,o.name,o.owner_id AS ownerId,p.display_name AS ownerName,o.starts_on AS startsOn,
   o.ends_on AS endsOn,o.key_results_json AS keyResultsJson,o.revision
   FROM penny_objectives o JOIN operators p ON p.id=o.owner_id ORDER BY o.name,o.id`),
  db.prepare(selectableOwners),
  db.prepare(`SELECT f.id,f.id AS slug,p.name || ' / ' || c.name || ' / ' || f.name AS name
   FROM penny_features f JOIN penny_components c ON c.id=f.component_id JOIN penny_products p ON p.id=c.product_id ORDER BY name,f.id`),
  db.prepare('SELECT id,slug,title AS name FROM decisions ORDER BY title,id'),
  db.prepare('SELECT id,slug,title AS name FROM roadmap_items ORDER BY title,id'),
  ...objectiveKinds.map(kind => {
   const {links, column} = targets[kind]
   return db.prepare(`SELECT objective_id AS objectiveId,${column} AS targetId FROM ${links} ORDER BY objective_id,${column}`)
  }),
 ])
 const links = new Map<string, Objective['links']>()
 for (const [index, kind] of objectiveKinds.entries()) {
  for (const {objectiveId, targetId} of linked[index].results as LinkRow[]) {
   const group = links.get(objectiveId) ?? {feature: [], decision: [], roadmap: []}
   group[kind].push(targetId)
   links.set(objectiveId, group)
  }
 }
 return {
  objectives: (objectives.results as unknown as StoredObjective[]).map(({keyResultsJson, ...objective}) => ({
   ...objective, keyResults: keyResults.parse(JSON.parse(keyResultsJson)),
   links: links.get(objective.id) ?? {feature: [], decision: [], roadmap: []},
  })),
  owners: owners.results as unknown as OwnershipOperator[],
  targets: { feature: features.results as Target[], decision: decisions.results as Target[], roadmap: roadmap.results as Target[] },
 }
}

export async function saveObjective(db: D1Database, id: string | null, input: ObjectiveInput, actor: string, now: string, revision?: number) {
 const key = id ?? createUlid()
 const values = [input.name, input.ownerId, input.startsOn, input.endsOn, JSON.stringify(input.keyResults)]
 // Validate the owner and revision in the same transaction as the write and audit.
 const [admission] = await db.batch<{revision: number | null; ownerAvailable: number}>([
  db.prepare(`SELECT (SELECT revision FROM penny_objectives WHERE id=?) AS revision, ${activeOwner} AS ownerAvailable`).bind(id, input.ownerId),
  id
   ? db.prepare(`UPDATE penny_objectives SET name=?,owner_id=?,starts_on=?,ends_on=?,key_results_json=?,revision=revision+1,updated_at=?
      WHERE id=? AND revision=? AND ${activeOwner}`).bind(...values, now, id, revision, input.ownerId)
   : db.prepare(`INSERT INTO penny_objectives(id,name,owner_id,starts_on,ends_on,key_results_json,created_at,updated_at)
      SELECT ?,?,?,?,?,?,?,? WHERE ${activeOwner}`).bind(key, ...values, now, now, input.ownerId),
  audit(db, actor, 'objective', key, id ? 'objective.updated' : 'objective.created', now, null, {afterChange: true}),
 ])
 const current = admission.results[0]
 if (id && current.revision === null) throw new MutationError(404, 'Objective not found.')
 if (id && current.revision !== revision) throw new MutationError(409, 'This objective changed. Reload before saving.')
 if (!current.ownerAvailable) throw new MutationError(422, 'Choose a current operator as the owner.')
 return {id: key}
}

export async function linkObjective(db: D1Database, id: string, input: ObjectiveLink, actor: string, now: string) {
 const {table, links, column} = targets[input.kind]
 const available = `EXISTS(SELECT 1 FROM penny_objectives WHERE id=?) AND EXISTS(SELECT 1 FROM ${table} WHERE id=?)`
 const [admission] = await db.batch<{available: number}>([
  db.prepare(`SELECT (${available}) AS available`).bind(id, input.targetId),
  input.linked
   ? db.prepare(`INSERT INTO ${links}(objective_id,${column}) SELECT ?,? WHERE ${available} ON CONFLICT DO NOTHING`)
     .bind(id, input.targetId, id, input.targetId)
   : db.prepare(`DELETE FROM ${links} WHERE objective_id=? AND ${column}=?`).bind(id, input.targetId),
  audit(db, actor, 'objective', id, `objective.${input.kind}.${input.linked ? 'linked' : 'unlinked'}`, now, {targetId: input.targetId}, {afterChange: true}),
 ])
 if (!admission.results[0].available) throw new MutationError(404, 'Objective or linked record not found.')
}
