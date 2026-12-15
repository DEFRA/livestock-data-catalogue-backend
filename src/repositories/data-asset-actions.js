import { publicationStates } from '#/reference-data/internal-codes.js'
import { saveDataAssetUpdate } from '#/repositories/data-asset-updates.js'
import { idFromText } from '#/repositories/ids.js'

const ACTION_STATES = Object.freeze([
  publicationStates.published,
  publicationStates.deprecated,
  publicationStates.retired
])
const ACTION_DATES = Object.freeze(['acceptanceDate', 'deletionDate'])
const PUBLICATION_STATE = 'publicationStateCode'

function isActionField([field, value]) {
  if (field === PUBLICATION_STATE) {
    return ACTION_STATES.includes(value)
  }
  return ACTION_DATES.includes(field) && value instanceof Date
}

function assertActionChange(set) {
  if (
    !ACTION_STATES.includes(set[PUBLICATION_STATE]) ||
    !Object.entries(set).every(isActionField)
  ) {
    throw new TypeError(
      'An action sets the publication state, and only the Acceptance or Deletion Date'
    )
  }
}

function toStoredRelationship({
  id,
  targetResourceIdentifier,
  relationshipTypeCode,
  description
}) {
  if (
    typeof targetResourceIdentifier !== 'string' ||
    typeof relationshipTypeCode !== 'string'
  ) {
    throw new TypeError("A relationship's target and type are text")
  }

  return {
    _id: idFromText(id),
    targetResourceIdentifier,
    relationshipTypeCode,
    ...(description !== undefined && { description })
  }
}

export async function saveDataAssetAction(
  database,
  { set, relationships, today, ...action }
) {
  assertActionChange(set)

  return saveDataAssetUpdate(database, {
    ...action,
    update: {
      $set: {
        ...set,
        ...(relationships && {
          relationships: relationships.map(toStoredRelationship)
        }),
        metadataDate: today
      }
    }
  })
}
