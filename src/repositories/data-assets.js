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

export { dataAssetOutcomes } from '#/repositories/data-asset-store.js'

const VISIBILITY_FIELDS = shownFieldsProjection([
  'identifier',
  PUBLICATION_STATE,
  'governanceAssignments'
])

const MAX_LINKING_DATA_ASSETS_READ = 1000

const LOCK_PREFIX = 'data-asset-identifier:'

function assertText(value) {
  if (typeof value !== 'string') {
    throw new TypeError("A data asset's title and description are text")
  }
}

export function dataAssetLockName(identifier) {
  assertIdentifier(identifier)
  return `${LOCK_PREFIX}${identifier}`
}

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
