import { attributeChange, historyEntry } from '#/domain/material-changes.js'
import {
  isFirstPublication,
  publicationActions,
  stateAfter
} from '#/domain/publication-states.js'
import { changeTypes } from '#/reference-data/internal-codes.js'

// What each action that changes a data asset's publication state does
// (rules, section 3): the fields it sets and what its change history entry
// records. Pure functions of the stored data asset and the action's
// values, so they're tested without a database. Whether the action may
// start from the data asset's state is `publication-states.js`'s rule.

const PUBLICATION_STATE = 'publicationState'

// The kind of change history entry each action makes
const CHANGE_TYPES = Object.freeze({
  [publicationActions.publish]: changeTypes.published,
  [publicationActions.deprecate]: changeTypes.deprecated,
  [publicationActions.retire]: changeTypes.retired
})

function stateChange(dataAsset, action) {
  return attributeChange(
    PUBLICATION_STATE,
    dataAsset.publicationStateCode,
    stateAfter(action)
  )
}

/**
 * What publishing a draft does (S26, Q29): it becomes PUBLISHED and, on its
 * first publication, today becomes its Acceptance Date. Publishing it
 * again, after a material change sent it back to Draft, keeps the first
 * Acceptance Date.
 * @param {{ publicationStateCode: string, acceptanceDate?: Date }} dataAsset
 * @param {{ today: Date }} options
 * @returns {{ set: { publicationStateCode: string, acceptanceDate?: Date }, recorded: { attributeChanges: object[], itemChanges: object[] } }}
 */
export function publicationOf(dataAsset, { today }) {
  const action = publicationActions.publish
  const first = isFirstPublication(dataAsset)

  return {
    set: {
      publicationStateCode: stateAfter(action),
      ...(first && { acceptanceDate: today })
    },
    recorded: {
      attributeChanges: [
        stateChange(dataAsset, action),
        ...(first ? [attributeChange('acceptanceDate', null, today)] : [])
      ],
      itemChanges: []
    }
  }
}

/**
 * An action's change history entry (BD6, A9): PUBLISHED, DEPRECATED or
 * RETIRED, with who took it, the role they acted in, when, and what it
 * recorded.
 * @param {string} action one of `publicationActions`
 * @param {{ attributeChanges: object[], itemChanges: object[] }} recorded
 * @param {{ madeBy: { userId: string, roleCode: string }, now: Date }} change
 * @returns {object}
 */
export function actionHistoryEntry(action, recorded, { madeBy, now }) {
  return historyEntry({
    changeTypeCode: CHANGE_TYPES[action],
    madeBy,
    now,
    changes: recorded
  })
}
