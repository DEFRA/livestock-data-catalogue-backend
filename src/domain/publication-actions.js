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

const PUBLICATION_STATE = 'publicationState'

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

export function actionHistoryEntry(action, recorded, { madeBy, now }) {
  return historyEntry({
    changeTypeCode: CHANGE_TYPES[action],
    madeBy,
    now,
    changes: recorded
  })
}
