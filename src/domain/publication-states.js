import {
  publicationChecks,
  publicationRecommendations
} from '#/domain/publication-checks.js'
import { publicationStates } from '#/reference-data/internal-codes.js'

// How a data asset moves between publication states (rules, section 3;
// S11, Q22, Q25, Q26, Q41, Q42). Only the service sets the state, and each
// change has its own action, so the publication checks can't be skipped.
// Saving a material change to a published data asset sends it back to
// Draft, which `data-asset-changes.js` decides. A state an administrator
// adds (BQ12) has no actions, so no data asset can enter or leave it.

/** The actions that change a data asset's publication state. */
export const publicationActions = Object.freeze({
  publish: 'publish',
  deprecate: 'deprecate',
  retire: 'retire'
})

const { draft, published, deprecated, retired } = publicationStates

// Each action: the states it can start from, the state it leads to, and
// what a data asset in any other state is told, in the story's words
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
  // A draft can be retired without being published (Q22)
  [publicationActions.retire]: Object.freeze({
    from: Object.freeze([draft, published, deprecated]),
    to: retired,
    refusal: 'A retired data asset cannot be retired again'
  })
})

// S11 and Q26: a deprecated or retired data asset never goes back to
// Published
const NOT_PUBLISHED_AGAIN =
  'A deprecated or retired data asset cannot be published again'

function stateChangeOf(action) {
  const stateChange = STATE_CHANGES[action]

  if (!stateChange) {
    throw new TypeError(`${action} isn't a publication action`)
  }
  return stateChange
}

/**
 * Whether the action can change a data asset in this publication state.
 * @param {string} action one of `publicationActions`
 * @param {string} publicationStateCode
 * @returns {boolean}
 */
export function isAllowedStateChange(action, publicationStateCode) {
  return stateChangeOf(action).from.includes(publicationStateCode)
}

/**
 * The publication state the action leads to.
 * @param {string} action one of `publicationActions`
 * @returns {string}
 */
export function stateAfter(action) {
  return stateChangeOf(action).to
}

/**
 * Why the action can't change a data asset in this publication state, in
 * the story's words, or `null` when it can (409 INVALID_STATE_CHANGE).
 * @param {string} action one of `publicationActions`
 * @param {string} publicationStateCode
 * @returns {string | null}
 */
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

/**
 * Whether this is the data asset's first publication: it has never been
 * published, so it has no Acceptance Date. Publishing it sets the
 * Acceptance Date to today (S26, Q29).
 * @param {{ acceptanceDate?: Date }} dataAsset
 * @returns {boolean}
 */
export function isFirstPublication(dataAsset) {
  return dataAsset.acceptanceDate === undefined
}

/**
 * Whether a Deletion Date may be recorded when retiring a data asset in
 * this state: only a published or deprecated one, whose data catalogue
 * users could reach (S06, S11). A draft is retired with no Deletion Date
 * (Q22).
 * @param {string} publicationStateCode
 * @returns {boolean}
 */
export function mayRecordDeletionDate(publicationStateCode) {
  return [published, deprecated].includes(publicationStateCode)
}

/**
 * What stands between a data asset and publishing it (S26; rules, section
 * 8): every outstanding publication check, all at once, and the
 * recommendations that don't stop it. On a first publication, today, which
 * becomes the Acceptance Date, mustn't be before the Creation Date (A10).
 * @param {Record<string, unknown>} dataAsset as stored
 * @param {{ today: Date }} options
 * @returns {{ outstanding: { code: string, message: string, member: string }[], recommendations: { code: string, message: string, member: string }[] }}
 */
export function publicationReadiness(dataAsset, { today }) {
  return {
    outstanding: publicationChecks(dataAsset, {
      today,
      firstPublication: isFirstPublication(dataAsset)
    }),
    recommendations: publicationRecommendations(dataAsset, { today })
  }
}
