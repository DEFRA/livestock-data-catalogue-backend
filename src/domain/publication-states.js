import {
  publicationChecks,
  publicationRecommendations
} from '#/domain/publication-checks.js'
import { publicationStates } from '#/reference-data/internal-codes.js'

export const publicationActions = Object.freeze({
  publish: 'publish',
  deprecate: 'deprecate',
  retire: 'retire'
})

const { draft, published, deprecated, retired } = publicationStates

const STATE_CHANGES = Object.freeze({
  [publicationActions.publish]: Object.freeze({
    from: Object.freeze([draft]),
    to: published,
    refusal: 'Only a draft can be published'
  }),
  [publicationActions.deprecate]: Object.freeze({
    from: Object.freeze([published]),
    to: deprecated,
    refusal: 'Only a published data asset can be deprecated'
  }),
  [publicationActions.retire]: Object.freeze({
    from: Object.freeze([draft, published, deprecated]),
    to: retired,
    refusal: 'A retired data asset cannot be retired again'
  })
})

const NOT_PUBLISHED_AGAIN =
  'A deprecated or retired data asset cannot be published again'

function stateChangeOf(action) {
  const stateChange = STATE_CHANGES[action]

  if (!stateChange) {
    throw new TypeError(`${action} isn't a publication action`)
  }
  return stateChange
}

export function isAllowedStateChange(action, publicationStateCode) {
  return stateChangeOf(action).from.includes(publicationStateCode)
}

export function stateAfter(action) {
  return stateChangeOf(action).to
}

export function stateChangeRefusal(action, publicationStateCode) {
  if (isAllowedStateChange(action, publicationStateCode)) {
    return null
  }

  const neverPublishedAgain =
    action === publicationActions.publish &&
    [deprecated, retired].includes(publicationStateCode)
  return neverPublishedAgain
    ? NOT_PUBLISHED_AGAIN
    : stateChangeOf(action).refusal
}

export function isFirstPublication(dataAsset) {
  return dataAsset.acceptanceDate === undefined
}

export function mayRecordDeletionDate(publicationStateCode) {
  return [published, deprecated].includes(publicationStateCode)
}

export function publicationReadiness(dataAsset, { today }) {
  return {
    outstanding: publicationChecks(dataAsset, {
      today,
      firstPublication: isFirstPublication(dataAsset)
    }),
    recommendations: publicationRecommendations(dataAsset, { today })
  }
}
