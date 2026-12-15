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

export const identifiers = Object.freeze({
  draft: 'DA81111',
  published: 'DA82222',
  deprecated: 'DA83333',
  deprecatedWithTwoStewards: 'DA84444',
  retired: 'DA85555',
  otherDraft: 'DA86666',
  noOwnerDraft: 'DA87777'
})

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

export function today() {
  return todayInLondon(new Date())
}

export function daysFromToday(days) {
  return businessDateToText(
    new Date(today().getTime() + days * ONE_DAY_MILLISECONDS)
  )
}

export function link(type, id) {
  return { data: { type, id } }
}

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

export function assignmentWithId(id, personId, roleCode, period) {
  return withId(id, storedAssignment(personId, roleCode, period))
}

export function custodianWithId(id, organisationId, period = {}) {
  return {
    _id: idFromText(id),
    organisationId: idFromText(organisationId),
    effectiveFromDate: day(period.from ?? '2026-01-01'),
    ...(period.to && { effectiveToDate: day(period.to) }),
    ...(period.withdrawn && { withdrawnFlag: true })
  }
}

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
