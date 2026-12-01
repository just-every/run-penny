import { NativeError } from '../auth/native-tokens'
import type { Row } from '../data/archive'
import { ratingsMatch, scorecardCriteria, scorecardEntity, scorecardId, scorecardName, scoreRatings, type Criteria, type ScorecardEntity } from './scorecard-model'

export function validateScorecardArchive(data: Record<string, Row[]>) {
 try {
  const cards = new Map(data.penny_scorecards.map(card => [scorecardId.parse(card.id), scorecardEntity.parse(card.entity)] as const))
  const versions = new Map<Row['id'], { entity: ScorecardEntity; criteria: Criteria }>()
  const versioned = new Set<Row['id']>()
  for (const version of data.penny_scorecard_versions) {
   const id = scorecardId.parse(version.id)
   const cardId = scorecardId.parse(version.scorecard_id)
   const entity = cards.get(cardId)
   if (!entity) throw Error('Unknown scorecard')
   scorecardName.parse(version.name)
   if (typeof version.revision !== 'number' || !Number.isSafeInteger(version.revision) || version.revision < 1) throw Error('Invalid revision')
   const criteria = scorecardCriteria.parse(JSON.parse(String(version.criteria_json)))
   versions.set(id, { entity, criteria })
   versioned.add(cardId)
  }
  if (versioned.size !== cards.size) throw Error('Missing scorecard version')
  for (const score of data.penny_scorecard_scores) {
   const version = versions.get(score.version_id)
   const ratings = scoreRatings.parse(JSON.parse(String(score.ratings_json)))
   if (!version || (score.request_id !== null ? 'requests' : 'features') !== version.entity || !ratingsMatch(version.criteria, ratings)) {
    throw Error('Invalid score')
   }
  }
 } catch {
  throw new NativeError('invalid_scorecard_archive', 400)
 }
}
