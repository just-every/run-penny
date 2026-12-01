import { z } from 'zod'
import { MutationError } from '@/core/app/operator-mutations'
import { createUlid } from '@/core/shared/ulid'
import { audit } from '../decisions/write-support'
import { ratingsMatch, scorecardCriteria, scoreRatings, type changeScorecard, type newScorecard, type scoreInput } from './scorecard-model'

interface StoredVersion { id: string; scorecard_id: string; revision: number; name: string; criteria_json: string }
interface StoredCard extends StoredVersion { entity: 'requests' | 'features' }

export const decodeVersion = (row: StoredVersion) => ({
 id: row.id, revision: row.revision, name: row.name, criteria: scorecardCriteria.parse(JSON.parse(row.criteria_json)),
})
const latestVersion = 'SELECT id FROM penny_scorecard_versions WHERE scorecard_id=c.id ORDER BY revision DESC LIMIT 1'
export async function listScorecards(db: D1Database) {
 const cards = await db.prepare(`SELECT c.id,v.name,c.entity FROM penny_scorecards c
  JOIN penny_scorecard_versions v ON v.id=(${latestVersion}) ORDER BY v.name,c.id`).all<Pick<StoredCard, 'id' | 'name' | 'entity'>>()
 return cards.results
}

function versionStatement(db: D1Database, id: string, revision: number, input: Pick<StoredVersion,'name'> & {criteria: unknown}, now: string) {
 return db.prepare('INSERT INTO penny_scorecard_versions(id,scorecard_id,revision,name,criteria_json,created_at) VALUES(?,?,?,?,?,?)')
  .bind(createUlid(), id, revision, input.name, JSON.stringify(input.criteria), now)
}

export async function createScorecard(db: D1Database, input: z.infer<typeof newScorecard>, actor: string, now: string) {
 const id = createUlid()
 await db.batch([
  db.prepare('INSERT INTO penny_scorecards(id,entity) VALUES(?,?)').bind(id, input.entity),
  versionStatement(db, id, 1, input, now),
  audit(db, actor, 'scorecard', id, 'scorecard.created', now),
 ])
 return { id }
}

async function currentVersion(db: D1Database, id: string, versionId: string) {
 const version = await db.prepare(`SELECT v.*,c.entity FROM penny_scorecards c
  JOIN penny_scorecard_versions v ON v.id=(${latestVersion}) WHERE c.id=?`).bind(id).first<StoredCard>()
 if (!version) throw new MutationError(404, 'Scorecard not found.')
 if (version.id !== versionId) throw staleScorecard()
 return version
}

function staleScorecard() {
 return new MutationError(409, 'The criteria changed. Reload this scorecard before saving.')
}

async function saveCurrent(db: D1Database, id: string, versionId: string, statements: D1PreparedStatement[]) {
 try {
  await db.batch([
   db.prepare(`SELECT CASE WHEN (SELECT id FROM penny_scorecard_versions WHERE scorecard_id=? ORDER BY revision DESC LIMIT 1)=?
    THEN 1 ELSE json('scorecard_stale_version') END`).bind(id, versionId),
   ...statements,
  ])
 } catch (error) {
  if (String(error).includes('scorecard_stale_version')) throw staleScorecard()
  if (String(error).includes('scorecard_missing_idea')) throw new MutationError(404, 'Idea not found.')
  throw error
 }
}

export async function reviseScorecard(db: D1Database, id: string, input: z.infer<typeof changeScorecard>, actor: string, now: string) {
 const version = await currentVersion(db, id, input.versionId)
 await saveCurrent(db, id, version.id, [
  versionStatement(db, id, version.revision + 1, input, now),
  audit(db, actor, 'scorecard', id, 'scorecard.revised', now),
 ])
 return { id }
}

export async function saveScore(db: D1Database, id: string, ideaId: string, input: z.infer<typeof scoreInput>, actor: string, now: string) {
 const version = await currentVersion(db, id, input.versionId)
 const criteria = decodeVersion(version).criteria
 if (!ratingsMatch(criteria, input.ratings)) throw new MutationError(422, 'Enter one rating within the scale for each criterion.')

 const request = version.entity === 'requests'
 const subject = request ? 'request_id' : 'feature_id'
 const idea = request ? 'requests WHERE id=? AND withdrawn_at IS NULL AND merged_into_request_id IS NULL' : 'penny_features WHERE id=?'
 await saveCurrent(db, id, version.id, [
  db.prepare(`SELECT CASE WHEN EXISTS(SELECT 1 FROM ${idea}) THEN 1 ELSE json('scorecard_missing_idea') END`).bind(ideaId),
  db.prepare(`INSERT INTO penny_scorecard_scores(id,version_id,${subject},operator_id,ratings_json,updated_at) VALUES(?,?,?,?,?,?)
   ON CONFLICT(version_id,${subject},operator_id) WHERE ${subject} IS NOT NULL
   DO UPDATE SET ratings_json=excluded.ratings_json,updated_at=excluded.updated_at`)
   .bind(createUlid(), version.id, ideaId, actor, JSON.stringify(input.ratings), now),
  audit(db, actor, 'scorecard', id, 'scorecard.scored', now),
 ])
 return { id }
}

export const decodeRatings = (json: string) => scoreRatings.parse(JSON.parse(json))
