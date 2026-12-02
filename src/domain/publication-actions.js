import { MAX_DATA_ASSET_LIST_ITEMS } from '#/common/constants/limits.js'
import { relationshipHistoryChanges } from '#/domain/data-asset-relationships.js'
import { attributeChange, historyEntry } from '#/domain/material-changes.js'
import {
  isFirstPublication,
  publicationActions,
  stateAfter
} from '#/domain/publication-states.js'
import {
  changeTypes,
  itemChangeKinds
} from '#/reference-data/internal-codes.js'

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

/** The relationship type a deprecation's replacement is recorded with. */
export const REPLACED_BY = 'REPLACED_BY'

function isReplacement({ relationshipTypeCode }) {
  return relationshipTypeCode === REPLACED_BY
}

function relationshipItemChanges(changeKindCode, relationships) {
  return relationships.flatMap(
    (relationship) =>
      relationshipHistoryChanges(changeKindCode, relationship).itemChanges
  )
}

// The REPLACED_BY relationships a replacement removes and adds: every
// earlier one to another data asset goes, and one to the replacement is
// kept if it's there already, so naming the same replacement again changes
// nothing
function replacementChanges(relationships, replacement) {
  const earlier = relationships.filter(isReplacement)
  const kept = earlier.find(
    ({ targetResourceIdentifier }) =>
      targetResourceIdentifier === replacement.targetResourceIdentifier
  )

  return {
    removed: earlier.filter((relationship) => relationship !== kept),
    added: kept
      ? []
      : [
          {
            id: replacement.id,
            targetResourceIdentifier: replacement.targetResourceIdentifier,
            relationshipTypeCode: REPLACED_BY
          }
        ]
  }
}

/**
 * What deprecating a published data asset does (S11, S16): it becomes
 * DEPRECATED and, when it names the data asset that replaces it, gains a
 * REPLACED_BY relationship to it, which replaces any earlier one. Naming
 * no replacement leaves its relationships as they are. Its lifecycle
 * state doesn't change. `listFull` says the relationship would be one
 * more than a data asset can hold (A8).
 * @param {{ publicationStateCode: string, relationships?: object[] }} dataAsset
 * @param {{ replacement: { id: string, targetResourceIdentifier: string } | null }} options
 *   the replacement, with its new relationship's internal ID, or `null`
 * @returns {{ set: { publicationStateCode: string }, relationships?: object[], recorded: { attributeChanges: object[], itemChanges: object[] }, listFull: boolean }}
 */
export function deprecationOf(dataAsset, { replacement }) {
  const action = publicationActions.deprecate
  const relationships = dataAsset.relationships ?? []
  const { removed, added } = replacement
    ? replacementChanges(relationships, replacement)
    : { removed: [], added: [] }
  const after = [
    ...relationships.filter((relationship) => !removed.includes(relationship)),
    ...added
  ]
  const changesRelationships = removed.length > 0 || added.length > 0

  return {
    set: { publicationStateCode: stateAfter(action) },
    ...(changesRelationships && { relationships: after }),
    recorded: {
      attributeChanges: [stateChange(dataAsset, action)],
      itemChanges: [
        ...relationshipItemChanges(itemChangeKinds.removed, removed),
        ...relationshipItemChanges(itemChangeKinds.added, added)
      ]
    },
    listFull: after.length > MAX_DATA_ASSET_LIST_ITEMS.relationships
  }
}

/**
 * What retiring a data asset does (S06, S11, Q22): it becomes RETIRED and
 * catalogue users no longer see it. A published or deprecated one can
 * record the date its data was deleted; the route refuses one for a draft.
 * @param {{ publicationStateCode: string, deletionDate?: Date }} dataAsset
 * @param {{ deletionDate?: Date }} options
 * @returns {{ set: { publicationStateCode: string, deletionDate?: Date }, recorded: { attributeChanges: object[], itemChanges: object[] } }}
 */
export function retirementOf(dataAsset, { deletionDate }) {
  const action = publicationActions.retire

  return {
    set: {
      publicationStateCode: stateAfter(action),
      ...(deletionDate && { deletionDate })
    },
    recorded: {
      attributeChanges: [
        stateChange(dataAsset, action),
        ...(deletionDate
          ? [
              attributeChange(
                'deletionDate',
                dataAsset.deletionDate,
                deletionDate
              )
            ]
          : [])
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
