import { ReadPreference } from 'mongodb'

import { MAX_DATA_ASSET_LIST_ITEMS } from '#/common/constants/limits.js'
import { collectionNames } from '#/database/collection-names.js'
import { CHANGEABLE_MEMBERS } from '#/domain/data-asset-changes.js'
import { newDataAsset } from '#/domain/data-asset-creation.js'
import { isDataAssetIdentifier } from '#/domain/identifiers.js'
import { creationChanges, historyEntry } from '#/domain/material-changes.js'
import { searchWordsOf } from '#/domain/search-words.js'
import {
  changeTypes,
  publicationStates
} from '#/reference-data/internal-codes.js'
import {
  addDataAssetChange,
  addDataAssetChanges,
  deleteDataAssetChanges
} from '#/repositories/data-asset-changes.js'
import {
  toDataAsset,
  toStoredEntry,
  toStoredFields
} from '#/repositories/data-asset-documents.js'
import { isDuplicateKeyOn } from '#/repositories/duplicate-keys.js'
import { idFromText, idToText, newId } from '#/repositories/ids.js'
import {
  caseInsensitiveQueryOptions,
  primaryQueryOptions,
  queryOptions
} from '#/repositories/query-options.js'
import {
  SHOWN_SYSTEM_FIELDS,
  onlyShownFields,
  shownFieldsProjection
} from '#/repositories/shown-fields.js'
import {
  createdAndUpdatedAttributes,
  revisionOutcomes,
  updateAtRevision
} from '#/repositories/system-attributes.js'
import {
  isUnknownCommitOutcome,
  writeWithFollowUp
} from '#/repositories/transactions.js'

// Data assets, with their distributions, assignments, custodians and
// relationships embedded (data model, section 3.1). A data asset is found
// by its identifier, which never changes, and titles are unique ignoring
// case, in any publication state, which the unique index enforces.

const TITLE_NAME = 'titleName'
const PUBLICATION_STATE = 'publicationStateCode'
// A saved change is the next revision
const NEXT_REVISION = 1

// Every business field the API can show: never who created or changed it,
// or its search words
const SHOWN_FIELDS = shownFieldsProjection([
  'identifier',
  TITLE_NAME,
  'description',
  'organisationId',
  PUBLICATION_STATE,
  'dataAssetTypeCode',
  'domainCode',
  'lifecycleStateCode',
  'updateFrequencyCode',
  'accessRightsDescription',
  'provenanceDescription',
  'creatorPersonId',
  'creationDate',
  'acceptanceDate',
  'modificationDate',
  'validFromDate',
  'validToDate',
  'metadataDate',
  'coverageStartDate',
  'coverageEndDate',
  'spatialCoverageDescription',
  'versionNumber',
  'lastReviewedDate',
  'nextReviewDate',
  'reviewFrequencyMonthQuantity',
  'lastReviewedByPersonId',
  'approvedByPersonId',
  'deletionDate',
  'deliveryGroupId',
  'informationAssetId',
  'categoryCodes',
  'keywordIds',
  'jurisdictionCodes',
  'relationships',
  'governanceAssignments',
  'custodians',
  'distributions',
  ...SHOWN_SYSTEM_FIELDS
])

// What decides whether a user can see a data asset that links to another
const VISIBILITY_FIELDS = shownFieldsProjection([
  'identifier',
  PUBLICATION_STATE,
  'governanceAssignments'
])

// The most data assets that link to a draft that are read to say which
// the user can see. Every one is counted, so any past this are counted as
// ones the user can't see
const MAX_LINKING_DATA_ASSETS_READ = 1000

const LOCK_PREFIX = 'data-asset-identifier:'

/**
 * What a write did, for the route to answer.
 */
export const dataAssetOutcomes = Object.freeze({
  deleted: 'DELETED',
  linked: 'LINKED',
  notFound: revisionOutcomes.notFound,
  revisionMismatch: revisionOutcomes.revisionMismatch,
  updated: revisionOutcomes.updated,
  titleNameInUse: 'TITLE_NAME_IN_USE'
})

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

function dataAssets(db) {
  return db.collection(collectionNames.dataAssets)
}

function assertIdentifier(identifier) {
  if (!isDataAssetIdentifier(identifier)) {
    throw new TypeError('A data asset identifier is DA and 5 characters')
  }
}

function assertText(value) {
  if (typeof value !== 'string') {
    throw new TypeError("A data asset's title and description are text")
  }
}

/**
 * The name of the lock on a data asset's identifier (A6): deleting a draft
 * and adding a relationship to it take the same lock, so they can't happen
 * at the same moment.
 * @param {string} identifier
 * @returns {string}
 */
export function dataAssetLockName(identifier) {
  assertIdentifier(identifier)
  return `${LOCK_PREFIX}${identifier}`
}

/**
 * Whether a data asset, in any state, has this title, ignoring case (S05).
 * Read from the primary, so a title taken a moment ago is found.
 * @param {import('mongodb').Db} db
 * @param {string} titleName
 * @param {{ exceptIdentifier?: string }} [options] a data asset to leave
 *   out, such as the one being renamed, which can change its title's case
 * @returns {Promise<boolean>}
 */
export async function isTitleNameInUse(
  db,
  titleName,
  { exceptIdentifier } = {}
) {
  assertText(titleName)
  if (exceptIdentifier !== undefined) {
    assertIdentifier(exceptIdentifier)
  }

  const found = await dataAssets(db).countDocuments(
    {
      [TITLE_NAME]: titleName,
      ...(exceptIdentifier && { identifier: { $ne: exceptIdentifier } })
    },
    caseInsensitiveQueryOptions({
      limit: 1,
      readPreference: ReadPreference.PRIMARY
    })
  )

  return found > 0
}

/**
 * One data asset by its identifier, in any state, or `null` if there's
 * none. The caller decides whether the user can see it.
 * @param {import('mongodb').Db} db
 * @param {string} identifier such as DA11111
 * @param {{ forChange?: boolean }} [options] `forChange` reads it from the
 *   primary, for a change to check its revision against
 * @returns {Promise<object | null>}
 */
export async function findDataAsset(
  db,
  identifier,
  { forChange = false } = {}
) {
  assertIdentifier(identifier)

  const options = forChange ? primaryQueryOptions : queryOptions
  const document = await dataAssets(db).findOne(
    { identifier },
    options({ projection: SHOWN_FIELDS })
  )

  return document && toDataAsset(document)
}

/**
 * The data assets with these identifiers that exist, such as the targets of
 * a data asset's relationships. The caller decides which the user can see.
 * @param {import('mongodb').Db} db
 * @param {string[]} identifiers at most a data asset's relationships
 * @returns {Promise<object[]>}
 */
export async function findDataAssetsByIdentifiers(db, identifiers) {
  const unique = [...new Set(identifiers)]

  if (unique.length > MAX_DATA_ASSET_LIST_ITEMS.relationships) {
    throw new TypeError('Too many data assets read at once')
  }
  unique.forEach(assertIdentifier)

  if (unique.length === 0) {
    return []
  }

  const documents = await dataAssets(db)
    .find(
      { identifier: { $in: unique } },
      queryOptions({ projection: SHOWN_FIELDS, limit: unique.length })
    )
    .toArray()

  return documents.map(toDataAsset)
}

/**
 * The data assets that relate to this one, whatever their state, and how
 * many there are: a draft they link to can't be deleted (D42).
 * @param {import('mongodb').Db} db
 * @param {string} identifier
 * @param {{ session?: import('mongodb').ClientSession }} [options]
 * @returns {Promise<{ total: number, linking: object[] }>}
 */
export async function findDataAssetsLinkingTo(
  db,
  identifier,
  { session } = {}
) {
  assertIdentifier(identifier)

  const filter = { 'relationships.targetResourceIdentifier': identifier }
  const total = await dataAssets(db).countDocuments(
    filter,
    queryOptions({ session })
  )

  if (total === 0) {
    return { total, linking: [] }
  }

  const documents = await dataAssets(db)
    .find(
      filter,
      queryOptions({
        projection: VISIBILITY_FIELDS,
        limit: MAX_LINKING_DATA_ASSETS_READ,
        session
      })
    )
    .toArray()

  return { total, linking: documents.map(toDataAsset) }
}

// The new data asset's document and its CREATED entry, with internal IDs
function newDocumentAndEntry(draft, { userId, now, roleCode }) {
  const { governanceAssignments, ...fields } = newDataAsset(draft)
  const assignments = governanceAssignments.map((assignment) => ({
    _id: newId(),
    ...assignment,
    personId: idFromText(assignment.personId)
  }))
  const document = {
    _id: newId(),
    identifier: draft.identifier,
    ...fields,
    // Throws a TypeError for anything but an internal ID, as text
    organisationId: idFromText(fields.organisationId),
    governanceAssignments: assignments,
    ...createdAndUpdatedAttributes({ userId, now }),
    ...searchWordsOf(fields)
  }
  const changes = creationChanges({
    ...document,
    governanceAssignments: assignments.map(({ _id, ...assignment }) => ({
      id: _id,
      ...assignment
    }))
  })

  return {
    document,
    entry: historyEntry({
      changeTypeCode: changeTypes.created,
      madeBy: { userId, roleCode },
      now,
      changes
    })
  }
}

// After a commit whose outcome is unknown: from the primary, and only what
// a majority has, so a write that could still roll back isn't counted
async function exists(db, filter) {
  const found = await dataAssets(db).countDocuments(
    filter,
    primaryQueryOptions({ limit: 1, readConcern: { level: 'majority' } })
  )
  return found > 0
}

// A commit whose outcome is unknown may still have saved the writes, so
// the service looks before it answers. If the write decided to change
// nothing (`ifUnknown.changes`), such as a delete refused because a data
// asset links to the draft, nothing was at stake, so that's the answer.
// Otherwise only the main write's record is looked for (its follow-up was
// in the same transaction): by its ID, or by `ifUnknown.filter`, such as
// the revision a change saved. If the look shows the change was saved,
// the answer is what the write decided. If not, or if the write itself
// failed, the error is thrown, so the user is told it failed and can try
// again
async function writeAndConfirm(database, { id, writes, ifUnknown }) {
  let decided

  try {
    const { result } = await writeWithFollowUp(database, {
      ...writes,
      write: async (session) => {
        decided = await writes.write(session)
        return decided
      },
      recordId: id
    })
    return result
  } catch (error) {
    if (!isUnknownCommitOutcome(error) || decided === undefined) {
      throw error
    }
    if (!ifUnknown.changes(decided)) {
      return decided
    }

    const saved =
      (await exists(database.db, ifUnknown.filter ?? { _id: id })) ===
      ifUnknown.savedWhenFound
    database.logger.warn(
      {
        event: {
          reason: 'ERR_COMMIT_OUTCOME_UNKNOWN',
          outcome: saved ? 'success' : 'failure'
        },
        record: { id: idToText(id) }
      },
      "A data asset write's commit outcome was unknown, so the service looked whether it was saved"
    )

    if (!saved) {
      throw error
    }
    return decided
  }
}

/**
 * Creates a draft data asset with the next identifier and its CREATED
 * change history entry, both or neither where MongoDB runs transactions
 * (`writeWithFollowUp`). A title in use, ignoring case, isn't saved. If the
 * commit's outcome is unknown, it looks whether the data asset was saved,
 * and only answers that it was if it finds it.
 * @param {{ db: import('mongodb').Db, client: import('mongodb').MongoClient, transactionsSupported: boolean, logger: object }} database
 * @param {{ identifier: string, titleName: string, description: string, organisationId: string, stewardPersonId: string, today: Date }} draft
 *   internal IDs as text
 * @param {{ userId: string, now: Date, roleCode: string }} change who
 *   creates it, when, and the role they act in
 * @returns {Promise<{ added: true, dataAsset: object, entry: object } | { added: false }>}
 */
export async function addDataAsset(database, draft, change) {
  assertIdentifier(draft.identifier)
  assertText(draft.titleName)
  assertText(draft.description)

  const { db } = database
  const { document, entry } = newDocumentAndEntry(draft, change)

  try {
    await writeAndConfirm(database, {
      id: document._id,
      ifUnknown: { savedWhenFound: true, changes: () => true },
      writes: {
        write: (session) => dataAssets(db).insertOne(document, { session }),
        followUp: (session) =>
          addDataAssetChange(db, document._id, entry, { session })
      }
    })
  } catch (error) {
    if (isDuplicateKeyOn(error, TITLE_NAME)) {
      return { added: false }
    }
    throw error
  }

  return {
    added: true,
    dataAsset: toDataAsset(onlyShownFields(document, SHOWN_FIELDS)),
    entry
  }
}

function isDeleted(result) {
  return result?.outcome === dataAssetOutcomes.deleted
}

async function deleteIfNotLinked(db, { id, identifier, revision }, session) {
  const linked = await findDataAssetsLinkingTo(db, identifier, { session })

  if (linked.total > 0) {
    return { outcome: dataAssetOutcomes.linked, ...linked }
  }

  const { deletedCount } = await dataAssets(db).deleteOne(
    {
      _id: id,
      systemRevisionNumber: revision,
      publicationStateCode: publicationStates.draft,
      acceptanceDate: { $exists: false }
    },
    queryOptions({ session })
  )

  if (deletedCount === 1) {
    return { outcome: dataAssetOutcomes.deleted }
  }

  const found = await dataAssets(db).countDocuments(
    { _id: id },
    queryOptions({
      limit: 1,
      session,
      readPreference: ReadPreference.PRIMARY
    })
  )

  return {
    outcome:
      found > 0
        ? dataAssetOutcomes.revisionMismatch
        : dataAssetOutcomes.notFound
  }
}

/**
 * Deletes a draft that has never been published, with its change history,
 * only if it's still at the revision the user last read and no data asset
 * relates to it, in any state (S05, Q26, D42). The caller holds the lock on
 * its identifier (`dataAssetLockName`), so a relationship to it can't be
 * added meanwhile (A6). Its identifier is never issued again. If the
 * commit's outcome is unknown, it looks whether the draft is gone, and only
 * answers that it was deleted if it is.
 * @param {{ db: import('mongodb').Db, client: import('mongodb').MongoClient, transactionsSupported: boolean, logger: object }} database
 * @param {{ id: string, identifier: string, revision: number }} draft its
 *   internal ID as text, its identifier and the revision the user last read
 * @returns {Promise<{ outcome: string, total?: number, linking?: object[] }>}
 */
export async function deleteDraftDataAsset(database, draft) {
  assertIdentifier(draft.identifier)
  if (!Number.isInteger(draft.revision)) {
    throw new TypeError('A revision is a whole number')
  }

  const { db } = database
  const id = idFromText(draft.id)

  return writeAndConfirm(database, {
    id,
    ifUnknown: { savedWhenFound: false, changes: isDeleted },
    writes: {
      write: (session) => deleteIfNotLinked(db, { ...draft, id }, session),
      followUp: async (session, written) => {
        if (isDeleted(written)) {
          await deleteDataAssetChanges(db, id, { session })
        }
      },
      followUpFailureMessage:
        'A draft was deleted without a transaction, but its change history could not be: remove the dataAssetChanges entries for record.id'
    }
  })
}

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

// Saves a change to a data asset only if it's still at the revision the
// user last read, with its change history entries, all or none where
// MongoDB runs transactions (`writeWithFollowUp`), which also waits for a
// majority, so a draft's delete, under the same lock, sees a relationship
// added to it. If the commit's outcome is unknown, it looks for the
// revision this change saved
async function saveDataAssetUpdate(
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
        dataAsset: toDataAsset(onlyShownFields(document, SHOWN_FIELDS))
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

// A change to a data asset's relationships also sets its Metadata Date
// and, if the change sends it back to Draft, its publication state
function relationshipsUpdate(update, { today, returnedToDraft }) {
  return {
    ...update,
    $set: {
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
    update: relationshipsUpdate(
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
    update: relationshipsUpdate(
      { $pull: { relationships: { _id: idFromText(relationshipId) } } },
      { today, returnedToDraft }
    )
  })
}
