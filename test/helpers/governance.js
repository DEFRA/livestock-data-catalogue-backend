// Shared set-up for the governance route tests (S17, BQ13, BQ26, D39):
// made-up data assets in each publication state, with made-up Data
// Owners, Data Stewards and Data Custodians. Dates are relative to today
// in London, so the rules for "current" and "every day from today on" are
// tested whatever the date. No real people or catalogue data.
import { collectionNames } from '#/database/collection-names.js'
import {
  businessDateToText,
  todayInLondon
} from '#/repositories/business-dates.js'
import { idFromText } from '#/repositories/ids.js'
import { validDocument } from '#test/helpers/catalogue-documents.js'
import {
  LIST_ADDRESS,
  day,
  storedAssignment,
  storedDataAsset
} from '#test/helpers/data-assets.js'

const ONE_DAY_MILLISECONDS = 86_400_000

/** The governance operations, as the OpenAPI document names them. */
export const operations = Object.freeze({
  addAssignment: Object.freeze({
    method: 'POST',
    path: `${LIST_ADDRESS}/{dataAssetIdentifier}/governance-assignments`
  }),
  changeAssignment: Object.freeze({
    method: 'PATCH',
    path: `${LIST_ADDRESS}/{dataAssetIdentifier}/governance-assignments/{assignmentId}`
  }),
  changeDataOwner: Object.freeze({
    method: 'POST',
    path: `${LIST_ADDRESS}/{dataAssetIdentifier}/data-owner-changes`
  }),
  addCustodian: Object.freeze({
    method: 'POST',
    path: `${LIST_ADDRESS}/{dataAssetIdentifier}/custodians`
  }),
  changeCustodian: Object.freeze({
    method: 'PATCH',
    path: `${LIST_ADDRESS}/{dataAssetIdentifier}/custodians/{custodianId}`
  })
})

/** The made-up data assets, by publication state. */
export const identifiers = Object.freeze({
  draft: 'DA81111',
  published: 'DA82222',
  deprecated: 'DA83333',
  deprecatedWithTwoStewards: 'DA84444',
  retired: 'DA85555',
  otherDraft: 'DA86666',
  noOwnerDraft: 'DA87777'
})

/** The made-up assignments' and custodianships' internal IDs. */
export const itemIds = Object.freeze({
  owner: '00000000-0000-4000-8000-000000000701',
  steward: '00000000-0000-4000-8000-000000000702',
  publishedOwner: '00000000-0000-4000-8000-000000000703',
  publishedSteward: '00000000-0000-4000-8000-000000000704',
  deprecatedOwner: '00000000-0000-4000-8000-000000000705',
  deprecatedSteward: '00000000-0000-4000-8000-000000000706',
  secondSteward: '00000000-0000-4000-8000-000000000707',
  retiredOwner: '00000000-0000-4000-8000-000000000708',
  otherSteward: '00000000-0000-4000-8000-000000000709',
  custodian: '00000000-0000-4000-8000-000000000801',
  publishedCustodian: '00000000-0000-4000-8000-000000000802',
  unknown: '00000000-0000-4000-8000-0000000007ff'
})

/** Today in London, as stored. */
export function today() {
  return todayInLondon(new Date())
}

/**
 * A date some days from today, as the API takes it: YYYY-MM-DD.
 * @param {number} days negative for the past
 * @returns {string}
 */
export function daysFromToday(days) {
  return businessDateToText(
    new Date(today().getTime() + days * ONE_DAY_MILLISECONDS)
  )
}

/** A to-one link in a request or response. */
export function link(type, id) {
  return { data: { type, id } }
}

/**
 * A new governance assignment, as a request sends it.
 * @param {{ personId: string, roleCode?: string, attributes?: object, person?: object, data?: object }} content
 */
export function newAssignmentDocument({
  personId,
  roleCode = 'DATA_STEWARD',
  attributes = { effectiveFromDate: daysFromToday(0) },
  person = link('people', personId),
  data = {}
}) {
  return {
    data: {
      type: 'dataAssetGovernanceAssignments',
      attributes,
      relationships: {
        person,
        governanceRole: link('dataAssetGovernanceRoles', roleCode)
      },
      ...data
    }
  }
}

/**
 * A change to an assignment or custodianship, as a request sends it.
 * @param {'dataAssetGovernanceAssignments' | 'dataAssetCustodians'} type
 * @param {string} id
 * @param {{ attributes?: object, relationships?: object, data?: object }} [content]
 */
export function periodChangeDocument(
  type,
  id,
  { attributes, relationships, data = {} } = {}
) {
  return {
    data: {
      type,
      id,
      ...(attributes && { attributes }),
      ...(relationships && { relationships }),
      ...data
    }
  }
}

/**
 * A change of Data Owner, as a request sends it.
 * @param {{ personId: string, endDate: string, startDate: string, data?: object }} content
 */
export function dataOwnerChangeDocument({
  personId,
  endDate,
  startDate,
  data = {}
}) {
  return {
    data: {
      type: 'dataOwnerChanges',
      attributes: {
        currentDataOwnerEffectiveToDate: endDate,
        newDataOwnerEffectiveFromDate: startDate
      },
      relationships: { newDataOwner: link('people', personId) },
      ...data
    }
  }
}

/**
 * A new Data Custodian, as a request sends it.
 * @param {{ organisationId: string, attributes?: object, organisation?: object, data?: object }} content
 */
export function newCustodianDocument({
  organisationId,
  attributes = { effectiveFromDate: daysFromToday(0) },
  organisation = link('organisations', organisationId),
  data = {}
}) {
  return {
    data: {
      type: 'dataAssetCustodians',
      attributes,
      relationships: { organisation },
      ...data
    }
  }
}

function withId(id, item) {
  return { ...item, _id: idFromText(id) }
}

/**
 * A stored assignment with a known internal ID.
 * @param {string} id
 * @param {string} personId
 * @param {'DATA_OWNER' | 'DATA_STEWARD'} roleCode
 * @param {{ from?: string, to?: string, withdrawn?: boolean }} [period]
 */
export function assignmentWithId(id, personId, roleCode, period) {
  return withId(id, storedAssignment(personId, roleCode, period))
}

/**
 * A stored custodianship with a known internal ID.
 * @param {string} id
 * @param {string} organisationId
 * @param {{ from?: string, to?: string, withdrawn?: boolean }} [period]
 */
export function custodianWithId(id, organisationId, period = {}) {
  return {
    _id: idFromText(id),
    organisationId: idFromText(organisationId),
    effectiveFromDate: day(period.from ?? '2026-01-01'),
    ...(period.to && { effectiveToDate: day(period.to) }),
    ...(period.withdrawn && { withdrawnFlag: true })
  }
}

/**
 * Adds the records a complete data asset links to: a keyword and an
 * information asset, and a second organisation to be a Data Custodian.
 * @param {import('mongodb').Db} db
 * @returns {Promise<{ keyword: string, informationAsset: string, custodianOrganisation: string }>}
 */
export async function insertGovernanceRecords(db) {
  const keyword = {
    ...validDocument(collectionNames.keywords),
    name: 'example governance keyword',
    languageCode: 'en'
  }
  const informationAsset = {
    ...validDocument(collectionNames.informationAssets),
    name: 'Example information asset for governance'
  }
  const custodianOrganisation = {
    ...validDocument(collectionNames.organisations),
    name: 'Example Custodian Agency'
  }
  delete custodianOrganisation.parentOrganisationId

  await db.collection(collectionNames.keywords).insertOne(keyword)
  await db
    .collection(collectionNames.informationAssets)
    .insertOne(informationAsset)
  await db
    .collection(collectionNames.organisations)
    .insertOne(custodianOrganisation)

  return {
    keyword: keyword._id.toHexString(),
    informationAsset: informationAsset._id.toHexString(),
    custodianOrganisation: custodianOrganisation._id.toHexString()
  }
}

/**
 * Everything the publication checks need (S26), as stored, with the
 * `creator` user as the Creator and an Acceptance Date from an earlier
 * publication.
 * @param {{ personIds: Record<string, string>, records: Record<string, string> }} seeded
 * @returns {object}
 */
export function completeFields({ personIds, records }) {
  return {
    dataAssetTypeCode: 'TRANSACTIONAL_DATA',
    domainCode: 'ANIMAL',
    lifecycleStateCode: 'ACTIVE',
    updateFrequencyCode: 'DAILY',
    accessRightsDescription: 'Example access rights',
    provenanceDescription: 'Example provenance',
    creatorPersonId: idFromText(personIds.creator),
    creationDate: day('2026-01-05'),
    acceptanceDate: day('2026-02-01'),
    modificationDate: day('2026-10-30'),
    validFromDate: day('2026-01-05'),
    categoryCodes: ['MOVEMENT'],
    keywordIds: [idFromText(records.keyword)],
    jurisdictionCodes: ['GB-ENG'],
    informationAssetId: idFromText(records.informationAsset),
    distributions: [
      {
        _id: idFromText('00000000-0000-4000-8000-000000000611'),
        name: 'Example governance API',
        distributionTypeCode: 'API',
        accessMethodCode: 'REST_API',
        distributionFormatCode: 'JSON',
        authenticationMethodCode: 'OAUTH2',
        licenceCode: 'OGL',
        accessReference: 'https://api.example.gov.uk/governance'
      }
    ]
  }
}

/**
 * The made-up data assets the tests change: a draft, published and
 * deprecated one, each with a Data Owner (the `owner` user) and a Data
 * Steward (the `steward` user) from 2026-01-01; a deprecated one with a
 * second Data Steward; a retired one; another steward's draft; and a
 * draft with no Data Owner. The draft and the published one have a Data
 * Custodian.
 * @param {{ organisationId: string, personIds: Record<string, string>, records: Record<string, string> }} seeded
 * @returns {object[]}
 */
export function governanceCatalogue(seeded) {
  const { organisationId, personIds, records } = seeded
  const governed = (ownerId, stewardId) => [
    assignmentWithId(ownerId, personIds.owner, 'DATA_OWNER'),
    assignmentWithId(stewardId, personIds.steward, 'DATA_STEWARD')
  ]
  const asset = (identifier, publicationStateCode, fields) =>
    storedDataAsset({
      identifier,
      organisationId,
      publicationStateCode,
      ...fields
    })
  const complete = completeFields(seeded)

  return [
    asset(identifiers.draft, 'DRAFT', {
      governanceAssignments: governed(itemIds.owner, itemIds.steward),
      custodians: [
        custodianWithId(itemIds.custodian, records.custodianOrganisation)
      ]
    }),
    asset(identifiers.published, 'PUBLISHED', {
      ...complete,
      governanceAssignments: governed(
        itemIds.publishedOwner,
        itemIds.publishedSteward
      ),
      custodians: [
        custodianWithId(
          itemIds.publishedCustodian,
          records.custodianOrganisation
        )
      ]
    }),
    asset(identifiers.deprecated, 'DEPRECATED', {
      ...complete,
      governanceAssignments: governed(
        itemIds.deprecatedOwner,
        itemIds.deprecatedSteward
      )
    }),
    asset(identifiers.deprecatedWithTwoStewards, 'DEPRECATED', {
      ...complete,
      governanceAssignments: [
        ...governed(itemIds.deprecatedOwner, itemIds.deprecatedSteward),
        assignmentWithId(
          itemIds.secondSteward,
          personIds.otherSteward,
          'DATA_STEWARD'
        )
      ]
    }),
    asset(identifiers.retired, 'RETIRED', {
      governanceAssignments: [
        assignmentWithId(itemIds.retiredOwner, personIds.owner, 'DATA_OWNER')
      ]
    }),
    asset(identifiers.otherDraft, 'DRAFT', {
      governanceAssignments: [
        assignmentWithId(
          itemIds.otherSteward,
          personIds.otherSteward,
          'DATA_STEWARD'
        )
      ]
    }),
    asset(identifiers.noOwnerDraft, 'DRAFT', {
      governanceAssignments: [
        assignmentWithId(itemIds.steward, personIds.steward, 'DATA_STEWARD')
      ]
    })
  ]
}
