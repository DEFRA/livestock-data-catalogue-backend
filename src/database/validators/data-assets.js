import {
  MAX_DATA_ASSET_LIST_ITEMS,
  MAX_REVIEW_FREQUENCY_MONTHS,
  MIN_REVIEW_FREQUENCY_MONTHS
} from '#/common/constants/limits.js'
import { DATA_ASSET_IDENTIFIER_PATTERN } from '#/common/constants/patterns.js'
import {
  relationshipTypes,
  updateFrequencies
} from '#/reference-data/code-lists.js'
import { codesOf } from '#/reference-data/frozen-list.js'
import {
  address,
  code,
  createdAndUpdatedAttributeNames,
  createdAttributes,
  date,
  documentWith,
  flag,
  id,
  listOf,
  matching,
  name,
  oneOf,
  text,
  updatedAttributes
} from '#/database/validators/fields.js'

// A data asset, with its distributions, governance assignments, custodians
// and relationships embedded (data model, section 3.1)

// A file can be bigger than 2 GB, so a long as well as an int
const byteSize = { bsonType: ['int', 'long'], minimum: 0 }
const words = listOf({ bsonType: 'string' })

const distribution = documentWith({
  required: ['_id', 'name'],
  properties: {
    _id: id,
    name,
    description: text,
    distributionTypeCode: code,
    accessMethodCode: code,
    distributionFormatCode: code,
    authenticationMethodCode: code,
    licenceCode: code,
    dataServiceId: id,
    accessReference: address,
    downloadReference: address,
    brokerReference: address,
    topicName: name,
    byteSizeQuantity: byteSize,
    versionNumber: name
  }
})

const governanceAssignment = documentWith({
  required: ['_id', 'personId', 'governanceRoleCode', 'effectiveFromDate'],
  properties: {
    _id: id,
    personId: id,
    governanceRoleCode: code,
    effectiveFromDate: date,
    effectiveToDate: date,
    withdrawnFlag: flag
  }
})

const custodian = documentWith({
  required: ['_id', 'organisationId', 'effectiveFromDate'],
  properties: {
    _id: id,
    organisationId: id,
    effectiveFromDate: date,
    effectiveToDate: date,
    withdrawnFlag: flag
  }
})

const relationship = documentWith({
  required: ['_id', 'targetResourceIdentifier', 'relationshipTypeCode'],
  properties: {
    _id: id,
    targetResourceIdentifier: address,
    relationshipTypeCode: oneOf(codesOf(relationshipTypes)),
    description: text
  }
})

export const dataAssetSchema = documentWith({
  required: [
    '_id',
    'identifier',
    'titleName',
    'description',
    'organisationId',
    'publicationStateCode',
    ...createdAndUpdatedAttributeNames,
    'systemSearchWords',
    'systemSearchTitleWords',
    'systemSearchKeywordWords'
  ],
  properties: {
    _id: id,
    identifier: matching(DATA_ASSET_IDENTIFIER_PATTERN),
    titleName: name,
    description: text,
    organisationId: id,
    publicationStateCode: code,
    dataAssetTypeCode: code,
    domainCode: code,
    lifecycleStateCode: code,
    updateFrequencyCode: oneOf(codesOf(updateFrequencies)),
    accessRightsDescription: text,
    provenanceDescription: text,
    creatorPersonId: id,
    creationDate: date,
    acceptanceDate: date,
    modificationDate: date,
    validFromDate: date,
    validToDate: date,
    metadataDate: date,
    coverageStartDate: date,
    coverageEndDate: date,
    spatialCoverageDescription: text,
    versionNumber: name,
    lastReviewedDate: date,
    nextReviewDate: date,
    reviewFrequencyMonthQuantity: {
      bsonType: 'int',
      minimum: MIN_REVIEW_FREQUENCY_MONTHS,
      maximum: MAX_REVIEW_FREQUENCY_MONTHS
    },
    lastReviewedByPersonId: id,
    approvedByPersonId: id,
    deletionDate: date,
    deliveryGroupId: id,
    informationAssetId: id,
    categoryCodes: listOf(code, { uniqueItems: true }),
    keywordIds: listOf(id, {
      maxItems: MAX_DATA_ASSET_LIST_ITEMS.keywordIds,
      uniqueItems: true
    }),
    jurisdictionCodes: listOf(code, { uniqueItems: true }),
    relationships: listOf(relationship, {
      maxItems: MAX_DATA_ASSET_LIST_ITEMS.relationships
    }),
    governanceAssignments: listOf(governanceAssignment, {
      maxItems: MAX_DATA_ASSET_LIST_ITEMS.governanceAssignments
    }),
    custodians: listOf(custodian, {
      maxItems: MAX_DATA_ASSET_LIST_ITEMS.custodians
    }),
    distributions: listOf(distribution, {
      maxItems: MAX_DATA_ASSET_LIST_ITEMS.distributions
    }),
    ...createdAttributes,
    ...updatedAttributes,
    systemSearchWords: words,
    systemSearchTitleWords: words,
    systemSearchKeywordWords: words
  }
})
