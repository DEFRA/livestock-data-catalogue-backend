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

export const TITLE_NAME = 'titleName'
export const PUBLICATION_STATE = 'publicationStateCode'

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

export const dataAssetOutcomes = Object.freeze({
  deleted: 'DELETED',
  linked: 'LINKED',
  notFound: revisionOutcomes.notFound,
  revisionMismatch: revisionOutcomes.revisionMismatch,
  updated: revisionOutcomes.updated,
  titleNameInUse: 'TITLE_NAME_IN_USE'
})

export function dataAssets(db) {
  return db.collection(collectionNames.dataAssets)
}

export function assertIdentifier(identifier) {
  if (!isDataAssetIdentifier(identifier)) {
    throw new TypeError('A data asset identifier is DA and 5 characters')
  }
}

export function toShownDataAsset(document) {
  return toDataAsset(onlyShownFields(document, SHOWN_FIELDS))
}

async function exists(db, filter) {
  const found = await dataAssets(db).countDocuments(
    filter,
    primaryQueryOptions({ limit: 1, readConcern: { level: 'majority' } })
  )
  return found > 0
}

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
