import { publicationStates } from '#/reference-data/internal-codes.js'
import { saveDataAssetUpdate } from '#/repositories/data-asset-updates.js'
import { idFromText } from '#/repositories/ids.js'

// The actions that change a data asset's publication state (rules,
// section 3): Publish, Deprecate and Retire. Each is saved only if the
// data asset is still at the revision the user last read (BD7), with its
// Metadata Date and its change history entry, all or none where MongoDB
// runs transactions, as `saveDataAssetUpdate` saves every change.

// The states an action can lead to: never back to Draft, which only a
// material change does, and never a state an administrator added (BQ12)
const ACTION_STATES = Object.freeze([
  publicationStates.published,
  publicationStates.deprecated,
  publicationStates.retired
])
// The dates an action can set: the Acceptance Date on a first publication
// (Q29) and the Deletion Date on a retirement (S06)
const ACTION_DATES = Object.freeze(['acceptanceDate', 'deletionDate'])
const PUBLICATION_STATE = 'publicationStateCode'

function isActionField([field, value]) {
  if (field === PUBLICATION_STATE) {
    return ACTION_STATES.includes(value)
  }
  return ACTION_DATES.includes(field) && value instanceof Date
}

// The caller builds the change from values it has checked, never from a
// request, but it's checked here too, so nothing else can be written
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
    // Throws a TypeError for anything but an internal ID, as text
    _id: idFromText(id),
    targetResourceIdentifier,
    relationshipTypeCode,
    ...(description !== undefined && { description })
  }
}

/**
 * Saves an action that changes a data asset's publication state, only if
 * it's still at the revision the user last read (BD7): its new state and,
 * where the action sets them, its Acceptance Date, Deletion Date or
 * relationships (the replacement a deprecation names, S16), with today as
 * its Metadata Date and the action's change history entry.
 * @param {{ db: import('mongodb').Db, client: import('mongodb').MongoClient, transactionsSupported: boolean, logger: object }} database
 * @param {object} action
 * @param {string} action.id the data asset's internal ID, as text
 * @param {number} action.revision the revision the user last read
 * @param {{ publicationStateCode: string, acceptanceDate?: Date, deletionDate?: Date }} action.set
 * @param {object[]} [action.relationships] every relationship the data
 *   asset has after the action, each with its internal ID as text
 * @param {Date} action.today its new Metadata Date
 * @param {object[]} action.entries its change history entry
 * @param {string} action.userId the user's Entra Object ID
 * @param {Date} action.now
 * @returns {Promise<{ outcome: string, dataAsset?: object }>}
 */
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
