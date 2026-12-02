import { CHANGEABLE_MEMBERS } from '#/domain/data-asset-changes.js'
import { publicationStates } from '#/reference-data/internal-codes.js'
import { addDataAssetChanges } from '#/repositories/data-asset-changes.js'
import {
  toStoredEntry,
  toStoredFields
} from '#/repositories/data-asset-documents.js'
import {
  PUBLICATION_STATE,
  TITLE_NAME,
  dataAssetOutcomes,
  dataAssets,
  toShownDataAsset,
  writeAndConfirm
} from '#/repositories/data-asset-store.js'
import { isDuplicateKeyOn } from '#/repositories/duplicate-keys.js'
import { idFromText, idToText, newId } from '#/repositories/ids.js'
import { updateAtRevision } from '#/repositories/system-attributes.js'

// Changes to a data asset's details and relationships (rules, section 5,
// steps 13 and 14): each is saved only if the data asset is still at the
// revision the user last read (BD7), with its Metadata Date and its change
// history entries, all or none where MongoDB runs transactions.

// A saved change is the next revision
const NEXT_REVISION = 1

// The fields a change to a data asset's details may set: its changeable
// members, the publication state when a material change sends it back to
// Draft, and the search words made from its title, description and
// keywords. The Metadata Date is set on every change
const CHANGEABLE_FIELDS = new Set([
  ...CHANGEABLE_MEMBERS.map(({ field }) => field),
  PUBLICATION_STATE,
  'systemSearchWords',
  'systemSearchTitleWords',
  'systemSearchKeywordWords'
])
// The fields a change may remove: never the title or description, which
// are needed to save
const REMOVABLE_FIELDS = new Set(
  CHANGEABLE_MEMBERS.map(({ field }) => field).filter(
    (field) => field !== TITLE_NAME && field !== 'description'
  )
)

function assertChangeable(set, unset) {
  if (
    !Object.keys(set).every((field) => CHANGEABLE_FIELDS.has(field)) ||
    !unset.every((field) => REMOVABLE_FIELDS.has(field))
  ) {
    throw new TypeError(
      "A change can only set or remove a data asset's details"
    )
  }
  // Only Publish, Deprecate and Retire change the state any other way
  if (
    set[PUBLICATION_STATE] !== undefined &&
    set[PUBLICATION_STATE] !== publicationStates.draft
  ) {
    throw new TypeError('A change can only send a data asset back to Draft')
  }
}

function isUpdated(written) {
  return written.outcome === dataAssetOutcomes.updated
}

/**
 * Saves an update to a data asset only if it's still at the revision the
 * user last read (BD7), with its change history entries, all or none where
 * MongoDB runs transactions (`writeWithFollowUp`), which also waits for a
 * majority, so a draft's delete, under the same lock, sees a relationship
 * added to it. If the commit's outcome is unknown, it looks for the
 * revision this change saved. The caller builds a safe update: from
 * values it has checked, never from a request.
 * @param {{ db: import('mongodb').Db, client: import('mongodb').MongoClient, transactionsSupported: boolean, logger: object }} database
 * @param {object} change
 * @param {string} change.id the data asset's internal ID, as text
 * @param {number} change.revision the revision the user last read
 * @param {object} change.update the MongoDB update
 * @param {object[]} change.entries its change history entries, if any,
 *   with internal IDs as text
 * @param {string} change.userId the user's Entra Object ID
 * @param {Date} change.now
 * @returns {Promise<{ outcome: string, dataAsset?: object }>}
 */
export async function saveDataAssetUpdate(
  database,
  { id, revision, update, entries, userId, now }
) {
  const { db } = database
  const internalId = idFromText(id)
  const storedEntries = entries.map(toStoredEntry)

  const { outcome, document } = await writeAndConfirm(database, {
    id: internalId,
    ifUnknown: {
      savedWhenFound: true,
      changes: isUpdated,
      filter: {
        _id: internalId,
        systemRevisionNumber: revision + NEXT_REVISION,
        systemUpdatedByUserId: userId,
        systemUpdatedDateTime: now
      }
    },
    writes: {
      write: (session) =>
        updateAtRevision(dataAssets(db), {
          id: internalId,
          revision,
          update,
          userId,
          now,
          session
        }),
      followUp: async (session, written) => {
        if (isUpdated(written) && storedEntries.length > 0) {
          await addDataAssetChanges(db, internalId, storedEntries, {
            session
          })
        }
      }
    }
  })

  return document
    ? {
        outcome,
        dataAsset: toShownDataAsset(document)
      }
    : { outcome }
}

/**
 * Changes a data asset's details only if it's still at the revision the
 * user last read (BD7), sets its Metadata Date, and adds its change
 * history entries, all or none where MongoDB runs transactions (rules,
 * section 5, steps 13 and 14). A title another data asset has, ignoring
 * case, isn't saved: the unique index decides when 2 saves take it at
 * once. If the commit's outcome is unknown, it looks for the revision this
 * change saved, and only answers that it was saved if it finds it.
 * @param {{ db: import('mongodb').Db, client: import('mongodb').MongoClient, transactionsSupported: boolean, logger: object }} database
 * @param {object} change
 * @param {string} change.id its internal ID, as text
 * @param {number} change.revision the revision the user last read
 * @param {Record<string, unknown>} change.set the fields to give new
 *   values, with internal IDs as text
 * @param {string[]} change.unset the optional fields to remove
 * @param {Date} change.today its new Metadata Date
 * @param {object[]} change.entries its change history entries, if any,
 *   from `changeHistoryEntries`, with internal IDs as text
 * @param {string} change.userId the user's Entra Object ID
 * @param {Date} change.now
 * @returns {Promise<{ outcome: string, dataAsset?: object }>}
 */
export async function changeDataAsset(
  database,
  { set, unset, today, ...change }
) {
  assertChangeable(set, unset)

  const update = {
    $set: { ...toStoredFields(set), metadataDate: today },
    ...(unset.length > 0 && {
      $unset: Object.fromEntries(unset.map((field) => [field, '']))
    })
  }

  try {
    return await saveDataAssetUpdate(database, { ...change, update })
  } catch (error) {
    if (isDuplicateKeyOn(error, TITLE_NAME)) {
      return { outcome: dataAssetOutcomes.titleNameInUse }
    }
    throw error
  }
}

/**
 * An update to the items a data asset holds, such as its relationships or
 * distributions, which also sets its Metadata Date and, if the change
 * sends it back to Draft, its publication state.
 * @param {object} update the MongoDB update to its items
 * @param {{ today: Date, returnedToDraft: boolean }} change
 * @returns {object}
 */
export function itemsUpdate(update, { today, returnedToDraft }) {
  return {
    ...update,
    $set: {
      ...update.$set,
      metadataDate: today,
      ...(returnedToDraft && { [PUBLICATION_STATE]: publicationStates.draft })
    }
  }
}

/**
 * Adds a relationship to a data asset (S16), only if it's still at the
 * revision the user last read, sets its Metadata Date and, with its change
 * history entries, what the change does to its publication state, as
 * `changeDataAsset` saves a change. The caller checks the rules first,
 * including that a data asset target exists and the user can see it,
 * under the lock on the target's identifier (A3, A6).
 * @param {{ db: import('mongodb').Db, client: import('mongodb').MongoClient, transactionsSupported: boolean, logger: object }} database
 * @param {object} change
 * @param {string} change.id the data asset's internal ID, as text
 * @param {number} change.revision the revision the user last read
 * @param {{ id: string, targetResourceIdentifier: string, relationshipTypeCode: string, description?: string }} change.relationship
 *   with its new internal ID, from `newRelationshipId`
 * @param {Date} change.today its new Metadata Date
 * @param {boolean} change.returnedToDraft whether the change sends it back
 *   to Draft
 * @param {object[]} change.entries its change history entries
 * @param {string} change.userId the user's Entra Object ID
 * @param {Date} change.now
 * @returns {Promise<{ outcome: string, dataAsset?: object }>}
 */
export async function addDataAssetRelationship(
  database,
  { relationship, today, returnedToDraft, ...change }
) {
  const { id, targetResourceIdentifier, relationshipTypeCode, description } =
    relationship
  if (
    typeof targetResourceIdentifier !== 'string' ||
    typeof relationshipTypeCode !== 'string' ||
    !['string', 'undefined'].includes(typeof description)
  ) {
    throw new TypeError(
      "A relationship's target, type and description are text"
    )
  }

  const item = {
    // Throws a TypeError for anything but an internal ID, as text
    _id: idFromText(id),
    targetResourceIdentifier,
    relationshipTypeCode,
    ...(description !== undefined && { description })
  }

  return saveDataAssetUpdate(database, {
    ...change,
    update: itemsUpdate(
      { $push: { relationships: item } },
      { today, returnedToDraft }
    )
  })
}

/**
 * A new relationship's internal ID, as text, made before it's saved, so
 * its change history entry can name it.
 * @returns {string}
 */
export function newRelationshipId() {
  return idToText(newId())
}

/**
 * Removes a relationship from a data asset (S16), including one whose
 * target the user can't see (A3), only if it's still at the revision the
 * user last read, and saves it as `addDataAssetRelationship` does. The
 * caller checks the data asset has it.
 * @param {{ db: import('mongodb').Db, client: import('mongodb').MongoClient, transactionsSupported: boolean, logger: object }} database
 * @param {object} change
 * @param {string} change.id the data asset's internal ID, as text
 * @param {number} change.revision the revision the user last read
 * @param {string} change.relationshipId its internal ID, as text
 * @param {Date} change.today its new Metadata Date
 * @param {boolean} change.returnedToDraft whether the change sends it back
 *   to Draft
 * @param {object[]} change.entries its change history entries
 * @param {string} change.userId the user's Entra Object ID
 * @param {Date} change.now
 * @returns {Promise<{ outcome: string, dataAsset?: object }>}
 */
export async function removeDataAssetRelationship(
  database,
  { relationshipId, today, returnedToDraft, ...change }
) {
  return saveDataAssetUpdate(database, {
    ...change,
    update: itemsUpdate(
      { $pull: { relationships: { _id: idFromText(relationshipId) } } },
      { today, returnedToDraft }
    )
  })
}
