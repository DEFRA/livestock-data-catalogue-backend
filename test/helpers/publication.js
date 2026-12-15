import { idFromText } from '#/repositories/ids.js'
import {
  LIST_ADDRESS,
  day,
  storedDataAsset
} from '#test/helpers/data-assets.js'
import {
  assignmentWithId,
  completeFields,
  custodianWithId,
  daysFromToday
} from '#test/helpers/governance.js'

const DATA_ASSET_ADDRESS = `${LIST_ADDRESS}/{dataAssetIdentifier}`

export const operations = Object.freeze({
  readChecks: Object.freeze({
    method: 'GET',
    path: `${DATA_ASSET_ADDRESS}/publication-checks`
  }),
  publish: Object.freeze({
    method: 'POST',
    path: `${DATA_ASSET_ADDRESS}/publications`
  }),
  deprecate: Object.freeze({
    method: 'POST',
    path: `${DATA_ASSET_ADDRESS}/deprecations`
  }),
  retire: Object.freeze({
    method: 'POST',
    path: `${DATA_ASSET_ADDRESS}/retirements`
  }),
  readChanges: Object.freeze({
    method: 'GET',
    path: `${DATA_ASSET_ADDRESS}/changes`
  })
})

export const identifiers = Object.freeze({
  readyDraft: 'DA91111',
  noCustodianDraft: 'DA91112',
  emptyDraft: 'DA91113',
  futureDraft: 'DA91114',
  returnedDraft: 'DA91115',
  published: 'DA91116',
  deprecated: 'DA91117',
  retired: 'DA91118',
  ownDraft: 'DA91119',
  otherPublished: 'DA92221',
  otherDeprecated: 'DA92222',
  hiddenDraft: 'DA92223',
  hiddenRetired: 'DA92224',
  unknown: 'DA99999'
})

export const FIRST_ACCEPTANCE_DATE = '2026-02-01'

export const EARLIER_REPLACEMENT_ID = '00000000-0000-4000-8000-000000000951'

function governedBy(personIds, key, prefix) {
  return [
    assignmentWithId(
      `00000000-0000-4000-8000-0000000009${prefix}1`,
      personIds.owner,
      'DATA_OWNER'
    ),
    assignmentWithId(
      `00000000-0000-4000-8000-0000000009${prefix}2`,
      personIds[key],
      'DATA_STEWARD'
    )
  ]
}

function neverPublished(complete) {
  const fields = { ...complete }
  delete fields.acceptanceDate
  return fields
}

export function publicationCatalogue(seeded) {
  const { organisationId, personIds, records } = seeded
  const complete = completeFields(seeded)
  const custodians = (prefix) => [
    custodianWithId(
      `00000000-0000-4000-8000-0000000009${prefix}9`,
      records.custodianOrganisation
    )
  ]
  const asset = (identifier, publicationStateCode, fields) =>
    storedDataAsset({
      identifier,
      organisationId,
      publicationStateCode,
      ...fields
    })
  const stewards = (prefix) => governedBy(personIds, 'steward', prefix)
  const others = (prefix) => governedBy(personIds, 'otherSteward', prefix)
  const futureDate = day(daysFromToday(3))

  return [
    asset(identifiers.readyDraft, 'DRAFT', {
      ...neverPublished(complete),
      governanceAssignments: stewards('1'),
      custodians: custodians('1')
    }),
    asset(identifiers.noCustodianDraft, 'DRAFT', {
      ...neverPublished(complete),
      governanceAssignments: stewards('2')
    }),
    asset(identifiers.emptyDraft, 'DRAFT', {
      governanceAssignments: [stewards('3')[1]]
    }),
    asset(identifiers.futureDraft, 'DRAFT', {
      ...neverPublished(complete),
      creationDate: futureDate,
      modificationDate: futureDate,
      validFromDate: futureDate,
      governanceAssignments: stewards('4'),
      custodians: custodians('4')
    }),
    asset(identifiers.returnedDraft, 'DRAFT', {
      ...complete,
      acceptanceDate: day(FIRST_ACCEPTANCE_DATE),
      governanceAssignments: stewards('5'),
      custodians: custodians('5')
    }),
    asset(identifiers.published, 'PUBLISHED', {
      ...complete,
      governanceAssignments: stewards('6'),
      relationships: [
        {
          _id: idFromText(EARLIER_REPLACEMENT_ID),
          targetResourceIdentifier: identifiers.otherDeprecated,
          relationshipTypeCode: 'REPLACED_BY'
        },
        {
          _id: idFromText('00000000-0000-4000-8000-000000000952'),
          targetResourceIdentifier: identifiers.otherPublished,
          relationshipTypeCode: 'RELATED_TO',
          description: 'Example related data'
        }
      ]
    }),
    asset(identifiers.deprecated, 'DEPRECATED', {
      ...complete,
      governanceAssignments: stewards('7')
    }),
    asset(identifiers.retired, 'RETIRED', {
      ...complete,
      governanceAssignments: stewards('8')
    }),
    asset(identifiers.ownDraft, 'DRAFT', {
      governanceAssignments: [stewards('a')[1]]
    }),
    asset(identifiers.otherPublished, 'PUBLISHED', {
      ...complete,
      governanceAssignments: others('b')
    }),
    asset(identifiers.otherDeprecated, 'DEPRECATED', {
      ...complete,
      governanceAssignments: others('c')
    }),
    asset(identifiers.hiddenDraft, 'DRAFT', {
      governanceAssignments: others('d')
    }),
    asset(identifiers.hiddenRetired, 'RETIRED', {
      ...complete,
      governanceAssignments: others('e')
    })
  ]
}

export function addressOf(identifier, name) {
  return `${LIST_ADDRESS}/${identifier}/${name}`
}

export function actionDocument(type, members = {}) {
  return { data: { type, ...members } }
}

export function takeAction(
  send,
  operation,
  identifier,
  payload,
  { as, ifMatch = '"1"', query = '' } = {}
) {
  const name = operation.path.split('/').at(-1)

  return send({
    method: operation.method,
    url: `${addressOf(identifier, name)}${query}`,
    as,
    payload,
    headers: ifMatch === null ? {} : { 'if-match': ifMatch }
  })
}
