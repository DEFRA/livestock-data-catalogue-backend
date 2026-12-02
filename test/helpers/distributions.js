// Shared set-up for the distribution route tests (S18 to S24, Q27): made-up
// data assets in each publication state, with made-up distributions, a
// keyword, an information asset and a data service to link to. No real
// people or catalogue data.
import { collectionNames } from '#/database/collection-names.js'
import { idFromText } from '#/repositories/ids.js'
import { validDocument } from '#test/helpers/catalogue-documents.js'
import {
  LIST_ADDRESS,
  day,
  storedAssignment,
  storedDataAsset
} from '#test/helpers/data-assets.js'

const DISTRIBUTIONS_PATH = `${LIST_ADDRESS}/{dataAssetIdentifier}/distributions`

/** The distribution operations, as the OpenAPI document names them. */
export const operations = Object.freeze({
  add: Object.freeze({ method: 'POST', path: DISTRIBUTIONS_PATH }),
  change: Object.freeze({
    method: 'PATCH',
    path: `${DISTRIBUTIONS_PATH}/{distributionId}`
  }),
  remove: Object.freeze({
    method: 'DELETE',
    path: `${DISTRIBUTIONS_PATH}/{distributionId}`
  })
})

/** The made-up data assets, by publication state. */
export const identifiers = Object.freeze({
  draft: 'DA21111',
  emptyDraft: 'DA22222',
  published: 'DA31111',
  deprecated: 'DA41111',
  deprecatedWithTwo: 'DA42222',
  retired: 'DA51111',
  otherDraft: 'DA61111'
})

/** The made-up distributions' internal IDs. */
export const distributionIds = Object.freeze({
  api: '00000000-0000-4000-8000-000000000601',
  stream: '00000000-0000-4000-8000-000000000602',
  publishedApi: '00000000-0000-4000-8000-000000000603',
  deprecatedApi: '00000000-0000-4000-8000-000000000604',
  deprecatedCsv: '00000000-0000-4000-8000-000000000605',
  otherApi: '00000000-0000-4000-8000-000000000606',
  unknown: '00000000-0000-4000-8000-0000000006ff'
})

export const API_NAME = 'Example API'
export const STREAM_NAME = 'Example movements stream'
export const BROKER = 'amqps://broker.example.gov.uk'
export const ACCESS = 'https://api.example.gov.uk/movements'

/** The distributions' address for a data asset. */
export function distributionsAddress(identifier) {
  return `${LIST_ADDRESS}/${identifier}/distributions`
}

/** A to-one link in a request or response. */
export function link(type, id) {
  return { data: id === null ? null : { type, id } }
}

/**
 * A new distribution, as a request sends it.
 * @param {{ attributes?: object, relationships?: object, data?: object }} [content]
 */
export function newDistributionDocument({
  attributes = { name: 'Example download' },
  relationships,
  data = {}
} = {}) {
  return {
    data: {
      type: 'distributions',
      attributes,
      ...(relationships && { relationships }),
      ...data
    }
  }
}

/**
 * A change to a distribution, as a request sends it.
 * @param {string} id
 * @param {{ attributes?: object, relationships?: object, data?: object }} [content]
 */
export function distributionChangeDocument(
  id,
  { attributes, relationships, data = {} } = {}
) {
  return {
    data: {
      type: 'distributions',
      id,
      ...(attributes && { attributes }),
      ...(relationships && { relationships }),
      ...data
    }
  }
}

// Everything the publication checks need of a distribution (S26)
function completeDistribution(id, name) {
  return {
    _id: idFromText(id),
    name,
    distributionTypeCode: 'API',
    accessMethodCode: 'REST_API',
    distributionFormatCode: 'JSON',
    authenticationMethodCode: 'OAUTH2',
    licenceCode: 'OGL',
    accessReference: ACCESS
  }
}

const STREAM = Object.freeze({
  _id: idFromText(distributionIds.stream),
  name: STREAM_NAME,
  distributionTypeCode: 'EVENT_STREAM',
  accessMethodCode: 'EVENT_BUS',
  distributionFormatCode: 'JSON_CLOUDEVENTS',
  brokerReference: BROKER,
  topicName: 'example.movements'
})

/**
 * Adds the records a distribution or a complete data asset links to: a
 * data service, a keyword and an information asset.
 * @param {import('mongodb').Db} db
 * @returns {Promise<{ dataService: string, keyword: string, informationAsset: string }>}
 *   their internal IDs, as text
 */
export async function insertLinkedRecords(db) {
  const inserted = {
    dataService: [
      collectionNames.dataServices,
      {
        ...validDocument(collectionNames.dataServices),
        titleName: 'Example distributions service'
      }
    ],
    keyword: [
      collectionNames.keywords,
      {
        ...validDocument(collectionNames.keywords),
        name: 'example distributions keyword',
        languageCode: 'en'
      }
    ],
    informationAsset: [
      collectionNames.informationAssets,
      {
        ...validDocument(collectionNames.informationAssets),
        name: 'Example information asset for distributions'
      }
    ]
  }

  await Promise.all(
    Object.values(inserted).map(([collectionName, document]) =>
      db.collection(collectionName).insertOne(document)
    )
  )

  return Object.fromEntries(
    Object.entries(inserted).map(([name, [, { _id }]]) => [
      name,
      _id.toHexString()
    ])
  )
}

/**
 * The made-up data assets the tests change: a draft with an API and an
 * event stream, and one with no distributions; complete published and deprecated ones, each with one
 * distribution, and a deprecated one with 2; a retired one; and another
 * steward's draft with a distribution of the same name as the first.
 * @param {{ organisationId: string, personIds: Record<string, string>, records: Record<string, string> }} seeded
 * @returns {object[]}
 */
export function distributionCatalogue({ organisationId, personIds, records }) {
  const governance = [
    storedAssignment(personIds.owner, 'DATA_OWNER'),
    storedAssignment(personIds.steward, 'DATA_STEWARD')
  ]
  const asset = (identifier, publicationStateCode, fields = {}) =>
    storedDataAsset({
      identifier,
      organisationId,
      publicationStateCode,
      governanceAssignments: governance,
      ...fields
    })
  // Everything the publication checks need (S26)
  const complete = (identifier, publicationStateCode, distributions) =>
    asset(identifier, publicationStateCode, {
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
      distributions
    })

  return [
    asset(identifiers.draft, 'DRAFT', {
      distributions: [
        completeDistribution(distributionIds.api, API_NAME),
        STREAM
      ]
    }),
    asset(identifiers.emptyDraft, 'DRAFT'),
    complete(identifiers.published, 'PUBLISHED', [
      completeDistribution(
        distributionIds.publishedApi,
        'Example published API'
      )
    ]),
    complete(identifiers.deprecated, 'DEPRECATED', [
      completeDistribution(distributionIds.deprecatedApi, API_NAME)
    ]),
    complete(identifiers.deprecatedWithTwo, 'DEPRECATED', [
      completeDistribution(distributionIds.deprecatedApi, API_NAME),
      completeDistribution(distributionIds.deprecatedCsv, 'Example CSV')
    ]),
    asset(identifiers.retired, 'RETIRED', {
      distributions: [completeDistribution(distributionIds.api, API_NAME)]
    }),
    asset(identifiers.otherDraft, 'DRAFT', {
      governanceAssignments: [
        storedAssignment(personIds.otherSteward, 'DATA_STEWARD')
      ],
      distributions: [completeDistribution(distributionIds.otherApi, API_NAME)]
    })
  ]
}
