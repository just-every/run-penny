import { NativeError } from '../auth/native-tokens'
import type { Row } from '../data/archive'
import { ratingsMatch, scorecardCriteria, scoreRatings, type Criteria } from './scorecard-model'

export function validateScorecardArchive(data: Record<string, Row[]>) {
 try {
  const cards = new Map(data.penny_scorecards.map(card => [card.id, card.entity]))
  const versions = new Map<Row['id'], { entity: Row['entity']; criteria: Criteria }>()
  const versioned = new Set<Row['id']>()
  for (const version of data.penny_scorecard_versions) {
   const entity = cards.get(version.scorecard_id)
   if (!entity) throw Error('Unknown scorecard')
   const criteria = scorecardCriteria.parse(JSON.parse(String(version.criteria_json)))
   versions.set(version.id, { entity, criteria })
   versioned.add(version.scorecard_id)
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
