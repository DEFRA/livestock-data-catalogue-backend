import { ReadPreference } from 'mongodb'

import { MAX_DATA_ASSET_LIST_ITEMS } from '#/common/constants/limits.js'
import { newDataAsset } from '#/domain/data-asset-creation.js'
import { creationChanges, historyEntry } from '#/domain/material-changes.js'
import { searchWordsOf } from '#/domain/search-words.js'
import {
  changeTypes,
  publicationStates
} from '#/reference-data/internal-codes.js'
import {
  addDataAssetChange,
  deleteDataAssetChanges
} from '#/repositories/data-asset-changes.js'
import { toDataAsset } from '#/repositories/data-asset-documents.js'
import {
  PUBLICATION_STATE,
  SHOWN_FIELDS,
  TITLE_NAME,
  assertIdentifier,
  dataAssetOutcomes,
  dataAssets,
  toShownDataAsset,
  writeAndConfirm
} from '#/repositories/data-asset-store.js'
import { isDuplicateKeyOn } from '#/repositories/duplicate-keys.js'
import { idFromText, newId } from '#/repositories/ids.js'
import {
  caseInsensitiveQueryOptions,
  primaryQueryOptions,
  queryOptions
} from '#/repositories/query-options.js'
import { shownFieldsProjection } from '#/repositories/shown-fields.js'
import { createdAndUpdatedAttributes } from '#/repositories/system-attributes.js'

// Data assets, with their distributions, assignments, custodians and
// relationships embedded (data model, section 3.1). A data asset is found
// by its identifier, which never changes, and titles are unique ignoring
// case, in any publication state, which the unique index enforces. This
// module reads, creates and deletes them; data-asset-updates.js changes
// their details and relationships.

// What a write did, for the route to answer: every write to a data asset
// shares one list
export { dataAssetOutcomes } from '#/repositories/data-asset-store.js'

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

// The fields a starting record can give a data asset besides what every new
// one starts with: a fixed list, so `details` can never set the identifier,
// the state, the owner, the governance or the audit fields
const STARTING_DETAIL_FIELDS = Object.freeze([
  'accessRightsDescription',
  'provenanceDescription',
  'spatialCoverageDescription',
  'deliveryGroupId',
  'informationAssetId',
  'validFromDate',
  'custodians',
  'dataAssetTypeCode',
  'domainCode',
  'lifecycleStateCode',
  'updateFrequencyCode',
  'categoryCodes',
  'keywordIds',
  'jurisdictionCodes',
  'distributions'
])

function assertStartingDetails(details = {}) {
  for (const field of Object.keys(details)) {
    if (!STARTING_DETAIL_FIELDS.includes(field)) {
      throw new TypeError(
        `A starting record can't set the data asset field ${field}`
      )
    }
  }
}

// The new data asset's document and its CREATED entry, with internal IDs.
// `details` are the other fields of a data asset the service adds itself
// (a starting record), in stored form: they come first, so they can never
// change what every new data asset starts with
function newDocumentAndEntry(draft, { userId, now, roleCode }) {
  assertStartingDetails(draft.details)

  const { governanceAssignments, ...fields } = {
    ...draft.details,
    ...newDataAsset(draft)
  }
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
    ...searchWordsOf({ ...fields, keywordNames: draft.keywordNames })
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

/**
 * Creates a draft data asset with the next identifier and its CREATED
 * change history entry, both or neither where MongoDB runs transactions
 * (`writeWithFollowUp`). A title in use, ignoring case, isn't saved. If the
 * commit's outcome is unknown, it looks whether the data asset was saved,
 * and only answers that it was if it finds it.
 * @param {{ db: import('mongodb').Db, client: import('mongodb').MongoClient, transactionsSupported: boolean, logger: object }} database
 * @param {{ identifier: string, titleName: string, description: string, organisationId: string, stewardPersonId?: string, today: Date, details?: object, keywordNames?: string[] }} draft
 *   internal IDs as text. With no `stewardPersonId` the data asset has no
 *   governance assignments. `details` and `keywordNames` are only for a
 *   starting record the service adds itself: its other fields, in stored
 *   form, and its keywords' names, for its search words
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
    dataAsset: toShownDataAsset(document),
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
