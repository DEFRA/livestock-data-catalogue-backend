import { collectionNames } from '#/database/collection-names.js'
import { isDataAssetIdentifier } from '#/domain/identifiers.js'
import { toDataAsset } from '#/repositories/data-asset-documents.js'
import { idToText } from '#/repositories/ids.js'
import { primaryQueryOptions } from '#/repositories/query-options.js'
import {
  SHOWN_SYSTEM_FIELDS,
  onlyShownFields,
  shownFieldsProjection
} from '#/repositories/shown-fields.js'
import { revisionOutcomes } from '#/repositories/system-attributes.js'
import {
  isUnknownCommitOutcome,
  writeWithFollowUp
} from '#/repositories/transactions.js'

// What every write to the data assets collection shares: the collection,
// the fields the API can show, what a write did, and how a write whose
// commit outcome is unknown is confirmed. The data assets repository
// (data-assets.js) reads, creates and deletes data assets, and the data
// asset updates repository (data-asset-updates.js) changes their details
// and relationships.

/** The title's field, which a unique index keeps unique ignoring case. */
export const TITLE_NAME = 'titleName'
/** The publication state's field. */
export const PUBLICATION_STATE = 'publicationStateCode'

// Every business field the API can show: never who created or changed it,
// or its search words
export const SHOWN_FIELDS = shownFieldsProjection([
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

/**
 * The data assets collection.
 * @param {import('mongodb').Db} db
 * @returns {import('mongodb').Collection}
 */
export function dataAssets(db) {
  return db.collection(collectionNames.dataAssets)
}

/**
 * Throws a TypeError for anything but a data asset identifier, such as
 * DA11111, so a request value can never be a query operator.
 * @param {unknown} identifier
 */
export function assertIdentifier(identifier) {
  if (!isDataAssetIdentifier(identifier)) {
    throw new TypeError('A data asset identifier is DA and 5 characters')
  }
}

/**
 * A data asset document as the routes and rules use it, with only the
 * fields the API can show.
 * @param {object} document
 * @returns {object}
 */
export function toShownDataAsset(document) {
  return toDataAsset(onlyShownFields(document, SHOWN_FIELDS))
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
export async function writeAndConfirm(database, { id, writes, ifUnknown }) {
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
