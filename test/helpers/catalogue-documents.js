import { Long } from 'mongodb'

import { collectionNames } from '#/database/collection-names.js'
import { newId } from '#/repositories/ids.js'

// Made-up documents that every validator accepts, one for each collection,
// with every optional field filled in so each field's type is checked. Each
// call gives a new `_id`. No real people or catalogue data.

const SAVED_AT = new Date('2026-11-01T09:00:00.000Z')
const EXAMPLE_USER_ID = 'aaaaaaaa-1111-4111-8111-111111111111'
const EXAMPLE_ENTRA_OBJECT_ID = 'cccccccc-3333-4333-8333-333333333333'

const created = {
  systemCreatedDateTime: SAVED_AT,
  systemCreatedByUserId: EXAMPLE_USER_ID
}
const createdAndUpdated = {
  ...created,
  systemUpdatedDateTime: SAVED_AT,
  systemUpdatedByUserId: EXAMPLE_USER_ID,
  systemRevisionNumber: 1
}

const day = (text) => new Date(`${text}T00:00:00.000Z`)

function dataAsset() {
  return {
    _id: newId(),
    identifier: 'DA11111',
    titleName: 'Example cattle movements',
    description: 'Made-up movements between example holdings',
    organisationId: newId(),
    publicationStateCode: 'DRAFT',
    dataAssetTypeCode: 'TRANSACTIONAL_DATA',
    domainCode: 'ANIMAL',
    lifecycleStateCode: 'ACTIVE',
    updateFrequencyCode: 'DAILY',
    accessRightsDescription: 'Example access rights',
    provenanceDescription: 'Example provenance',
    creatorPersonId: newId(),
    creationDate: day('2026-01-05'),
    acceptanceDate: day('2026-02-01'),
    modificationDate: day('2026-10-30'),
    validFromDate: day('2026-01-05'),
    validToDate: day('2027-01-04'),
    metadataDate: day('2026-11-01'),
    coverageStartDate: day('2025-01-01'),
    coverageEndDate: day('2025-12-31'),
    spatialCoverageDescription: 'Example region',
    versionNumber: '1.0',
    lastReviewedDate: day('2026-06-01'),
    nextReviewDate: day('2027-06-01'),
    reviewFrequencyMonthQuantity: 12,
    lastReviewedByPersonId: newId(),
    approvedByPersonId: newId(),
    deletionDate: day('2027-12-31'),
    deliveryGroupId: newId(),
    informationAssetId: newId(),
    categoryCodes: ['MOVEMENT', 'BOVINE'],
    keywordIds: [newId(), newId()],
    jurisdictionCodes: ['GB-ENG'],
    relationships: [
      {
        _id: newId(),
        targetResourceIdentifier: 'DA11112',
        relationshipTypeCode: 'DERIVED_FROM',
        description: 'Example relationship'
      }
    ],
    governanceAssignments: [
      {
        _id: newId(),
        personId: newId(),
        governanceRoleCode: 'DATA_OWNER',
        effectiveFromDate: day('2026-01-05'),
        effectiveToDate: day('2026-12-31'),
        withdrawnFlag: false
      }
    ],
    custodians: [
      {
        _id: newId(),
        organisationId: newId(),
        effectiveFromDate: day('2026-01-05'),
        effectiveToDate: day('2026-12-31'),
        withdrawnFlag: false
      }
    ],
    distributions: [
      {
        _id: newId(),
        name: 'Example movements API',
        description: 'Example distribution',
        distributionTypeCode: 'API',
        accessMethodCode: 'REST_API',
        distributionFormatCode: 'JSON',
        authenticationMethodCode: 'OAUTH2',
        licenceCode: 'OGL',
        dataServiceId: newId(),
        accessReference: 'https://api.example.gov.uk/movements',
        downloadReference: 'https://files.example.gov.uk/movements.json',
        brokerReference: 'amqps://broker.example.gov.uk',
        topicName: 'example-movements',
        byteSizeQuantity: Long.fromString('5000000000'),
        versionNumber: '1.0'
      }
    ],
    ...createdAndUpdated,
    systemSearchWords: ['example', 'cattle', 'movements'],
    systemSearchTitleWords: ['example', 'cattle', 'movements'],
    systemSearchKeywordWords: ['cattle']
  }
}

function referenceValue(extraFields = {}, description = 'Example value') {
  return {
    _id: newId(),
    code: 'EXAMPLE_VALUE',
    name: 'Example value',
    ...(description === null ? {} : { description }),
    ...extraFields,
    ...created
  }
}

const builders = {
  [collectionNames.dataAssets]: dataAsset,
  [collectionNames.organisations]: () => ({
    _id: newId(),
    name: 'Example Agency',
    abbreviatedName: 'EA',
    description: 'A made-up organisation',
    websiteReference: 'https://www.example.gov.uk',
    parentOrganisationId: newId(),
    organisationTypeCode: 'EXECUTIVE_AGENCY',
    ...createdAndUpdated
  }),
  [collectionNames.people]: () => ({
    _id: newId(),
    entraObjectId: EXAMPLE_ENTRA_OBJECT_ID,
    organisationId: newId(),
    ...createdAndUpdated
  }),
  [collectionNames.deliveryGroups]: () => ({
    _id: newId(),
    name: 'Example delivery group',
    organisationId: newId(),
    description: 'A made-up delivery group',
    ...createdAndUpdated
  }),
  [collectionNames.dataServices]: () => ({
    _id: newId(),
    titleName: 'Example movements service',
    description: 'A made-up data service',
    endpointReference: 'https://api.example.gov.uk',
    ...createdAndUpdated
  }),
  [collectionNames.informationAssets]: () => ({
    _id: newId(),
    name: 'Example information asset',
    securityClassificationCode: 'OFFICIAL',
    retentionPeriodDescription: 'Kept for 7 years',
    ...createdAndUpdated
  }),
  [collectionNames.keywords]: () => ({
    _id: newId(),
    name: 'gwartheg',
    languageCode: 'cy',
    ...created
  }),
  [collectionNames.organisationTypes]: () => referenceValue(),
  [collectionNames.dataAssetTypes]: () => referenceValue(),
  [collectionNames.domains]: () => referenceValue(),
  [collectionNames.dataAssetLifecycleStates]: () => referenceValue(),
  [collectionNames.publicationStates]: () => referenceValue(),
  [collectionNames.categories]: () =>
    referenceValue({
      vocabularyReference: 'https://vocabulary.example.gov.uk/example'
    }),
  [collectionNames.jurisdictions]: () =>
    referenceValue({ reference: 'https://www.example.gov.uk/example' }),
  [collectionNames.dataAssetGovernanceRoles]: () => referenceValue(),
  [collectionNames.distributionTypes]: () => referenceValue(),
  [collectionNames.accessMethods]: () => referenceValue(),
  [collectionNames.distributionFormats]: () =>
    referenceValue({ mediaType: 'application/example+json' }),
  [collectionNames.authenticationMethods]: () => referenceValue(),
  [collectionNames.licences]: () =>
    referenceValue(
      {
        versionNumber: '1.0',
        reference: 'https://www.example.gov.uk/licence'
      },
      null
    ),
  [collectionNames.dataAssetChanges]: () => ({
    _id: newId(),
    dataAssetId: newId(),
    changeTypeCode: 'CHANGED',
    madeByRoleCode: 'DATA_STEWARD',
    attributeChanges: [
      { attributeName: 'domain', previousValue: 'ANIMAL', newValue: 'HOLDING' },
      { attributeName: 'creationDate', newValue: day('2026-01-05') }
    ],
    itemChanges: [
      { memberName: 'categories', changeKindCode: 'ADDED', code: 'BOVINE' }
    ],
    ...created
  }),
  [collectionNames.identifierSequences]: () => ({
    _id: newId(),
    name: 'exampleSequence',
    lastIssuedNumber: -1
  }),
  [collectionNames.databaseChanges]: () => ({
    _id: newId(),
    name: '2026-01-example-change',
    appliedDateTime: SAVED_AT
  })
}

/**
 * A new made-up document that the collection's validator accepts.
 * @param {string} collectionName
 * @returns {object}
 */
export function validDocument(collectionName) {
  return builders[collectionName]()
}
