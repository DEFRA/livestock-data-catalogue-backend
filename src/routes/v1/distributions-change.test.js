import { Long } from 'mongodb'

import { collectionNames } from '#/database/collection-names.js'
import { todayInLondon } from '#/repositories/business-dates.js'
import { idFromText } from '#/repositories/ids.js'
import {
  auditEventsIn,
  captureStdout,
  insertDataAssets,
  logLinesIn,
  resetDataAssets,
  seedOrganisationAndPeople,
  sender,
  startDataAssetServer,
  stopDataAssetServer,
  users
} from '#test/helpers/data-assets.js'
import {
  ACCESS,
  API_NAME,
  BROKER,
  STREAM_NAME,
  distributionCatalogue,
  distributionChangeDocument,
  distributionIds,
  distributionsAddress,
  identifiers,
  insertLinkedRecords,
  link,
  operations
} from '#test/helpers/distributions.js'
import { expectResponseToMatchOpenApi } from '#test/helpers/openapi.js'

vi.mock('@defra/hapi-auth-oidc', async () =>
  (await import('#test/helpers/web-identity.js')).hapiAuthOidcStandIn()
)

const { change: CHANGE, remove: REMOVE } = operations

function bodyOf(response) {
  return JSON.parse(response.payload)
}

function codesOf(response) {
  return bodyOf(response).errors.map(({ code }) => code)
}

describe('#data assets: change and remove a distribution (S18 to S24, Q27)', () => {
  let server
  let send
  let lines
  let seeded

  beforeAll(async () => {
    let stub
    ;({ server, stub } = await startDataAssetServer())
    send = sender(server)
    const { organisationId, personIds } = await seedOrganisationAndPeople(
      server.db,
      stub
    )
    const records = await insertLinkedRecords(server.db)
    seeded = { organisationId, personIds, records }
  })

  beforeEach(async () => {
    await resetDataAssets(server.db)
    await insertDataAssets(server.db, ...distributionCatalogue(seeded))
    lines = captureStdout()
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  afterAll(async () => {
    await stopDataAssetServer(server)
  })

  function headersFor(ifMatch) {
    return ifMatch === null ? {} : { 'if-match': ifMatch }
  }

  function change(identifier, id, content, options = {}) {
    const { as = users.steward, ifMatch = '"1"', payload } = options
    return send({
      ...CHANGE,
      url: `${distributionsAddress(identifier)}/${id}`,
      as,
      payload: payload ?? distributionChangeDocument(id, content),
      headers: headersFor(ifMatch)
    })
  }

  function remove(identifier, id, options = {}) {
    const { as = users.steward, ifMatch = '"1"' } = options
    return send({
      ...REMOVE,
      url: `${distributionsAddress(identifier)}/${id}`,
      as,
      headers: headersFor(ifMatch)
    })
  }

  async function checked(responsePromise, operation) {
    const response = await responsePromise
    await expectResponseToMatchOpenApi(response, operation)
    return response
  }

  async function changed(identifier, id, content, options) {
    const response = await checked(
      change(identifier, id, content, options),
      CHANGE
    )
    expect(response.statusCode).toBe(200)
    return response
  }

  function stored(identifier) {
    return server.db
      .collection(collectionNames.dataAssets)
      .findOne({ identifier })
  }

  async function storedDistribution(identifier, id) {
    const { distributions = [] } = await stored(identifier)
    return distributions.find(({ _id }) => _id.toHexString() === id)
  }

  async function historyOf(identifier) {
    const { _id } = await stored(identifier)
    return server.db
      .collection(collectionNames.dataAssetChanges)
      .find({ dataAssetId: _id }, { sort: { systemCreatedDateTime: 1 } })
      .toArray()
  }

  describe('S18 to S24: change a distribution', () => {
    test('200 with the changed distribution, meta.returnedToDraft and the data asset’s new ETag', async () => {
      const response = await changed(identifiers.draft, distributionIds.api, {
        attributes: { description: 'Example movements, by holding' },
        relationships: {
          licence: link('licences', 'NOT_APPLICABLE'),
          dataService: link('dataServices', seeded.records.dataService)
        }
      })

      expect(response.headers.etag).toBe('"2"')
      expect(bodyOf(response)).toEqual({
        data: {
          type: 'distributions',
          id: distributionIds.api,
          attributes: {
            name: API_NAME,
            description: 'Example movements, by holding',
            accessReference: ACCESS
          },
          relationships: {
            distributionType: link('distributionTypes', 'API'),
            accessMethod: link('accessMethods', 'REST_API'),
            distributionFormat: link('distributionFormats', 'JSON'),
            authenticationMethod: link('authenticationMethods', 'OAUTH2'),
            licence: link('licences', 'NOT_APPLICABLE'),
            dataService: link('dataServices', seeded.records.dataService)
          }
        },
        meta: { returnedToDraft: false }
      })
      const saved = await stored(identifiers.draft)
      expect(saved.metadataDate).toEqual(todayInLondon(new Date()))
      expect(saved.distributions).toHaveLength(2)
    })

    test('A Distribution is delivered by at most one Data Service: a list of them is refused and nothing is saved', async () => {
      const response = await checked(
        change(identifiers.draft, distributionIds.api, {
          relationships: {
            dataService: {
              data: [
                { type: 'dataServices', id: seeded.records.dataService },
                { type: 'dataServices', id: '0'.repeat(24) }
              ]
            }
          }
        }),
        CHANGE
      )

      expect(response.statusCode).toBe(400)
      expect(bodyOf(response).errors).toEqual([
        expect.objectContaining({
          code: 'INVALID_FORMAT',
          source: { pointer: '/data/relationships/dataService/data' }
        })
      ])
      const saved = await storedDistribution(
        identifiers.draft,
        distributionIds.api
      )
      expect(saved).not.toHaveProperty('dataServiceId')
    })

    test('REG-AC-063: a rename shows in the change history, with each member changed, an audit event and one log line, never the name', async () => {
      await changed(identifiers.draft, distributionIds.api, {
        attributes: { name: 'Example renamed API' },
        relationships: {
          dataService: link('dataServices', seeded.records.dataService)
        }
      })

      const [entry] = await historyOf(identifiers.draft)
      expect(entry).toMatchObject({
        changeTypeCode: 'CHANGED',
        madeByRoleCode: 'DATA_STEWARD',
        attributeChanges: [],
        itemChanges: [
          {
            memberName: 'distributions',
            changeKindCode: 'CHANGED',
            itemName: 'Example renamed API',
            attributeChanges: [
              {
                attributeName: 'name',
                previousValue: API_NAME,
                newValue: 'Example renamed API'
              },
              {
                attributeName: 'dataService',
                previousValue: null,
                newValue: idFromText(seeded.records.dataService)
              }
            ]
          }
        ]
      })
      expect(entry.itemChanges[0].itemId).toEqual(
        idFromText(distributionIds.api)
      )
      expect(auditEventsIn(lines)).toEqual([
        expect.objectContaining({
          event: expect.objectContaining({ action: 'distribution-changed' }),
          dataAsset: { id: identifiers.draft },
          distribution: { id: distributionIds.api },
          change: { memberNames: ['distributions'] }
        })
      ])
      expect(logLinesIn(lines, 'Distribution changed')).toHaveLength(1)
      expect(lines.join('\n')).not.toContain('Example renamed API')
    })

    test('Q41: any change on a published data asset sends it back to Draft', async () => {
      const response = await changed(
        identifiers.published,
        distributionIds.publishedApi,
        { attributes: { versionNumber: '2.0' } }
      )

      expect(bodyOf(response).meta).toEqual({ returnedToDraft: true })
      expect((await stored(identifiers.published)).publicationStateCode).toBe(
        'DRAFT'
      )
      expect(
        (await historyOf(identifiers.published)).map(
          ({ changeTypeCode }) => changeTypeCode
        )
      ).toEqual(['CHANGED', 'RETURNED_TO_DRAFT'])
    })

    test('D40: saving the values it already has changes nothing: 200, the same ETag, no history and no audit', async () => {
      const response = await changed(
        identifiers.published,
        distributionIds.publishedApi,
        {
          attributes: {
            name: 'Example published API',
            accessReference: ACCESS
          },
          relationships: { licence: link('licences', 'OGL') }
        }
      )

      expect(response.headers.etag).toBe('"1"')
      expect(bodyOf(response).meta).toEqual({ returnedToDraft: false })
      const saved = await stored(identifiers.published)
      expect(saved.publicationStateCode).toBe('PUBLISHED')
      expect(saved.systemRevisionNumber).toBe(1)
      expect(await historyOf(identifiers.published)).toEqual([])
      expect(auditEventsIn(lines)).toEqual([])
    })

    test('null, and optional text that’s blank, remove a value; REG-AC-067: choosing "None" removes the data service', async () => {
      await server.db.collection(collectionNames.dataAssets).updateOne(
        { identifier: identifiers.draft },
        {
          $set: {
            'distributions.0.dataServiceId': idFromText(
              seeded.records.dataService
            ),
            'distributions.0.versionNumber': '1.0'
          }
        }
      )

      const response = await changed(identifiers.draft, distributionIds.api, {
        attributes: { accessReference: null, versionNumber: '  ' },
        relationships: {
          dataService: link('dataServices', null),
          licence: link('licences', null)
        }
      })

      expect(bodyOf(response).data).toMatchObject({
        attributes: { name: API_NAME },
        relationships: expect.not.objectContaining({
          dataService: expect.anything(),
          licence: expect.anything()
        })
      })
      const distribution = await storedDistribution(
        identifiers.draft,
        distributionIds.api
      )
      for (const field of [
        'accessReference',
        'versionNumber',
        'dataServiceId',
        'licenceCode'
      ]) {
        expect(distribution).not.toHaveProperty(field)
      }
    })

    test.each([
      ['null', null],
      ['blank', '   ']
    ])(
      'its name can’t be removed: a %s name gets 400 REQUIRED',
      async (_scenario, name) => {
        const response = await checked(
          change(identifiers.draft, distributionIds.api, {
            attributes: { name }
          }),
          CHANGE
        )

        expect(response.statusCode).toBe(400)
        expect(codesOf(response)).toEqual(['REQUIRED'])
      }
    )

    test('a file size over 2 GB is saved as a BSON long', async () => {
      await changed(identifiers.draft, distributionIds.api, {
        attributes: { byteSizeQuantity: 3_000_000_000 }
      })

      const document = await server.db
        .collection(collectionNames.dataAssets)
        .findOne({ identifier: identifiers.draft }, { promoteLongs: false })
      expect(document.distributions[0].byteSizeQuantity).toEqual(
        Long.fromNumber(3_000_000_000)
      )
    })
  })

  describe('S18: names on a change', () => {
    test('another distribution’s name, ignoring case, gets 409 DISTRIBUTION_NAME_IN_USE', async () => {
      const response = await checked(
        change(identifiers.draft, distributionIds.api, {
          attributes: { name: STREAM_NAME.toUpperCase() }
        }),
        CHANGE
      )

      expect(response.statusCode).toBe(409)
      expect(bodyOf(response).errors).toEqual([
        expect.objectContaining({
          code: 'DISTRIBUTION_NAME_IN_USE',
          source: { pointer: '/data/attributes/name' }
        })
      ])
      expect(
        (await storedDistribution(identifiers.draft, distributionIds.api)).name
      ).toBe(API_NAME)
    })

    test('its own name in other case is a rename', async () => {
      await changed(identifiers.draft, distributionIds.api, {
        attributes: { name: 'EXAMPLE API' }
      })

      expect(
        (await storedDistribution(identifiers.draft, distributionIds.api)).name
      ).toBe('EXAMPLE API')
    })
  })

  describe('A2, REG-BR-019: an event stream whose type changes', () => {
    test('loses its broker reference and topic name, and the history says so', async () => {
      const response = await changed(
        identifiers.draft,
        distributionIds.stream,
        {
          relationships: { distributionType: link('distributionTypes', 'API') }
        }
      )

      expect(bodyOf(response).data.attributes).toEqual({ name: STREAM_NAME })
      const distribution = await storedDistribution(
        identifiers.draft,
        distributionIds.stream
      )
      expect(distribution).not.toHaveProperty('brokerReference')
      expect(distribution).not.toHaveProperty('topicName')
      const [entry] = await historyOf(identifiers.draft)
      expect(entry.itemChanges[0].attributeChanges).toEqual([
        {
          attributeName: 'distributionType',
          previousValue: 'EVENT_STREAM',
          newValue: 'API'
        },
        {
          attributeName: 'brokerReference',
          previousValue: BROKER,
          newValue: null
        },
        {
          attributeName: 'topicName',
          previousValue: 'example.movements',
          newValue: null
        }
      ])
    })

    test('loses them even when the same change sends them', async () => {
      await changed(identifiers.draft, distributionIds.stream, {
        attributes: {
          brokerReference: 'kafka://broker.example.gov.uk:9092',
          topicName: 'example.other'
        },
        relationships: { distributionType: link('distributionTypes', null) }
      })

      const distribution = await storedDistribution(
        identifiers.draft,
        distributionIds.stream
      )
      expect(distribution).not.toHaveProperty('distributionTypeCode')
      expect(distribution).not.toHaveProperty('brokerReference')
      expect(distribution).not.toHaveProperty('topicName')
    })

    test('keeps them while it stays an event stream', async () => {
      await changed(identifiers.draft, distributionIds.stream, {
        attributes: { topicName: 'example.movements.v2' },
        relationships: {
          distributionType: link('distributionTypes', 'EVENT_STREAM')
        }
      })

      expect(
        await storedDistribution(identifiers.draft, distributionIds.stream)
      ).toMatchObject({
        brokerReference: BROKER,
        topicName: 'example.movements.v2'
      })
    })
  })

  describe('a change that can’t be saved', () => {
    test.each([
      ['accessReference', 'javascript:alert(1)'],
      ['downloadReference', 'sftp://files.example.gov.uk/movements.csv'],
      ['brokerReference', 'nats://broker.example.gov.uk']
    ])('BQ24: %s %j gets 400 INVALID_URI', async (member, address) => {
      const response = await checked(
        change(identifiers.draft, distributionIds.stream, {
          attributes: { [member]: address }
        }),
        CHANGE
      )

      expect(response.statusCode).toBe(400)
      expect(codesOf(response)).toEqual(['INVALID_URI'])
    })

    test('a negative byte size gets 400 NEGATIVE_BYTE_SIZE', async () => {
      const response = await checked(
        change(identifiers.draft, distributionIds.api, {
          attributes: { byteSizeQuantity: -5 }
        }),
        CHANGE
      )

      expect(response.statusCode).toBe(400)
      expect(codesOf(response)).toEqual(['NEGATIVE_BYTE_SIZE'])
    })

    test('an unknown code and an unknown data service get 404, at once', async () => {
      const response = await checked(
        change(identifiers.draft, distributionIds.api, {
          relationships: {
            distributionFormat: link('distributionFormats', 'PDF'),
            dataService: link(
              'dataServices',
              '00000000-0000-4000-8000-0000000005ff'
            )
          }
        }),
        CHANGE
      )

      expect(response.statusCode).toBe(404)
      expect(codesOf(response)).toEqual([
        'UNKNOWN_CODE',
        'UNKNOWN_DATA_SERVICE'
      ])
    })

    test.each([
      [
        'a distribution it doesn’t have',
        identifiers.draft,
        distributionIds.unknown
      ],
      [
        'another data asset’s distribution',
        identifiers.draft,
        distributionIds.otherApi
      ],
      ['an ID that isn’t one', identifiers.draft, 'not-an-id'],
      [
        'a data asset with no distributions',
        identifiers.emptyDraft,
        distributionIds.api
      ]
    ])('%s gets 404 NOT_FOUND', async (_scenario, identifier, id) => {
      const response = await checked(
        change(identifier, id, { attributes: { name: 'Example' } }),
        CHANGE
      )

      expect(response.statusCode).toBe(404)
      expect(codesOf(response)).toEqual(['NOT_FOUND'])
    })

    test('a body whose type or id isn’t the address’s gets 409 ID_MISMATCH', async () => {
      const otherType = await checked(
        change(identifiers.draft, distributionIds.api, undefined, {
          payload: {
            data: {
              type: 'dataAssets',
              id: distributionIds.api,
              attributes: { name: 'Example' }
            }
          }
        }),
        CHANGE
      )
      const otherId = await checked(
        change(identifiers.draft, distributionIds.api, undefined, {
          payload: distributionChangeDocument(distributionIds.stream, {
            attributes: { name: 'Example' }
          })
        }),
        CHANGE
      )

      expect(otherType.statusCode).toBe(409)
      expect(codesOf(otherType)).toEqual(['ID_MISMATCH'])
      expect(otherId.statusCode).toBe(409)
      expect(codesOf(otherId)).toEqual(['ID_MISMATCH'])
    })

    test('without If-Match it gets 428, and with an old one 412', async () => {
      const content = { attributes: { versionNumber: '2.0' } }
      const missing = await checked(
        change(identifiers.draft, distributionIds.api, content, {
          ifMatch: null
        }),
        CHANGE
      )
      const old = await checked(
        change(identifiers.draft, distributionIds.api, content, {
          ifMatch: '"2"'
        }),
        CHANGE
      )

      expect(missing.statusCode).toBe(428)
      expect(old.statusCode).toBe(412)
      expect((await stored(identifiers.draft)).systemRevisionNumber).toBe(1)
    })

    test('a retired data asset can’t change: 409 RETIRED_IS_READ_ONLY', async () => {
      const response = await checked(
        change(identifiers.retired, distributionIds.api, {
          attributes: { versionNumber: '2.0' }
        }),
        CHANGE
      )

      expect(response.statusCode).toBe(409)
      expect(codesOf(response)).toEqual(['RETIRED_IS_READ_ONLY'])
    })

    test.each([
      ['no token', null, 401],
      ['a catalogue user', users.catalogueUser, 403],
      ['a user with only the DataOwner role', users.dataOwnerOnly, 403],
      ['a data steward who doesn’t manage it', users.otherSteward, 403]
    ])('%s gets %i on a published one', async (_who, as, status) => {
      const response = await checked(
        change(
          identifiers.published,
          distributionIds.publishedApi,
          { attributes: { versionNumber: '2.0' } },
          { as }
        ),
        CHANGE
      )

      expect(response.statusCode).toBe(status)
      expect((await stored(identifiers.published)).systemRevisionNumber).toBe(1)
    })
  })

  describe('Q42: a deprecated data asset', () => {
    test('a change that would make it newly fail a publication check gets 409 DEPRECATED_MUST_STAY_COMPLETE, naming the member, and nothing is saved', async () => {
      const response = await checked(
        change(identifiers.deprecated, distributionIds.deprecatedApi, {
          relationships: { licence: link('licences', null) }
        }),
        CHANGE
      )

      expect(response.statusCode).toBe(409)
      expect(bodyOf(response).errors).toEqual([
        expect.objectContaining({
          code: 'DEPRECATED_MUST_STAY_COMPLETE',
          detail:
            'Catalogue users can still see this data asset, so it must keep everything it needs to be published: Distribution "Example API" needs a Licence',
          meta: {
            member: `distributions/${distributionIds.deprecatedApi}/licence`
          }
        })
      ])
      expect((await stored(identifiers.deprecated)).systemRevisionNumber).toBe(
        1
      )
    })

    test('any other change is saved, and it stays deprecated, with a history entry', async () => {
      const response = await changed(
        identifiers.deprecated,
        distributionIds.deprecatedApi,
        { relationships: { licence: link('licences', 'NOT_APPLICABLE') } }
      )

      expect(bodyOf(response).meta).toEqual({ returnedToDraft: false })
      expect((await stored(identifiers.deprecated)).publicationStateCode).toBe(
        'DEPRECATED'
      )
      expect(await historyOf(identifiers.deprecated)).toHaveLength(1)
    })
  })

  describe('Q27: remove a distribution', () => {
    test('200 with meta.returnedToDraft and the data asset’s new ETag; it’s gone, and the history records it', async () => {
      const response = await checked(
        remove(identifiers.draft, distributionIds.api),
        REMOVE
      )

      expect(response.statusCode).toBe(200)
      expect(bodyOf(response)).toEqual({ meta: { returnedToDraft: false } })
      expect(response.headers.etag).toBe('"2"')
      const saved = await stored(identifiers.draft)
      expect(saved.distributions.map(({ name }) => name)).toEqual([STREAM_NAME])
      expect(saved.metadataDate).toEqual(todayInLondon(new Date()))
      const [entry] = await historyOf(identifiers.draft)
      expect(entry).toMatchObject({
        changeTypeCode: 'CHANGED',
        itemChanges: [
          {
            memberName: 'distributions',
            changeKindCode: 'REMOVED',
            itemId: idFromText(distributionIds.api),
            itemName: API_NAME
          }
        ]
      })
      expect(auditEventsIn(lines)).toEqual([
        expect.objectContaining({
          event: expect.objectContaining({ action: 'distribution-removed' }),
          dataAsset: { id: identifiers.draft },
          distribution: { id: distributionIds.api },
          change: { memberNames: ['distributions'] }
        })
      ])
      expect(logLinesIn(lines, 'Distribution removed')).toHaveLength(1)
    })

    test('A5: removing one from a published data asset sends it back to Draft', async () => {
      const response = await checked(
        remove(identifiers.published, distributionIds.publishedApi),
        REMOVE
      )

      expect(bodyOf(response)).toEqual({ meta: { returnedToDraft: true } })
      expect((await stored(identifiers.published)).publicationStateCode).toBe(
        'DRAFT'
      )
    })

    test('Q27, Q42: a deprecated data asset can’t lose its only distribution: 409 DEPRECATED_MUST_STAY_COMPLETE', async () => {
      const response = await checked(
        remove(identifiers.deprecated, distributionIds.deprecatedApi),
        REMOVE
      )

      expect(response.statusCode).toBe(409)
      expect(bodyOf(response).errors).toEqual([
        expect.objectContaining({
          code: 'DEPRECATED_MUST_STAY_COMPLETE',
          meta: { member: 'distributions' }
        })
      ])
      expect((await stored(identifiers.deprecated)).distributions).toHaveLength(
        1
      )
    })

    test('a deprecated data asset can lose one of 2 distributions, and stays deprecated', async () => {
      const response = await checked(
        remove(identifiers.deprecatedWithTwo, distributionIds.deprecatedCsv),
        REMOVE
      )

      expect(response.statusCode).toBe(200)
      const saved = await stored(identifiers.deprecatedWithTwo)
      expect(saved.publicationStateCode).toBe('DEPRECATED')
      expect(saved.distributions.map(({ name }) => name)).toEqual([API_NAME])
    })

    test.each([
      [
        'a distribution it doesn’t have',
        identifiers.draft,
        distributionIds.unknown
      ],
      [
        'another data asset’s distribution',
        identifiers.draft,
        distributionIds.otherApi
      ],
      ['an ID that isn’t one', identifiers.draft, 'not-an-id'],
      [
        'a data asset with no distributions',
        identifiers.emptyDraft,
        distributionIds.api
      ]
    ])('%s gets 404 NOT_FOUND', async (_scenario, identifier, id) => {
      const response = await checked(remove(identifier, id), REMOVE)

      expect(response.statusCode).toBe(404)
      expect((await stored(identifier)).systemRevisionNumber).toBe(1)
    })

    test('without If-Match it gets 428, and with an old one 412', async () => {
      const missing = await checked(
        remove(identifiers.draft, distributionIds.api, { ifMatch: null }),
        REMOVE
      )
      const old = await checked(
        remove(identifiers.draft, distributionIds.api, { ifMatch: '"2"' }),
        REMOVE
      )

      expect(missing.statusCode).toBe(428)
      expect(old.statusCode).toBe(412)
      expect((await stored(identifiers.draft)).distributions).toHaveLength(2)
    })

    test('someone who saved first since it was read gets 412, and nothing else is removed', async () => {
      const responses = await Promise.all([
        remove(identifiers.draft, distributionIds.api),
        remove(identifiers.draft, distributionIds.stream)
      ])

      expect(responses.map(({ statusCode }) => statusCode).sort()).toEqual([
        200, 412
      ])
      expect((await stored(identifiers.draft)).distributions).toHaveLength(1)
    })

    test('a retired data asset can’t change: 409 RETIRED_IS_READ_ONLY', async () => {
      const response = await checked(
        remove(identifiers.retired, distributionIds.api),
        REMOVE
      )

      expect(response.statusCode).toBe(409)
      expect(codesOf(response)).toEqual(['RETIRED_IS_READ_ONLY'])
    })

    test.each([
      ['no token', identifiers.draft, null, 401],
      ['a catalogue user', identifiers.published, users.catalogueUser, 403],
      [
        'a user with only the DataOwner role',
        identifiers.published,
        users.dataOwnerOnly,
        403
      ],
      [
        'a data steward who doesn’t manage a published one',
        identifiers.published,
        users.otherSteward,
        403
      ],
      [
        'a data steward who doesn’t manage a draft',
        identifiers.draft,
        users.otherSteward,
        404
      ]
    ])('%s gets %i', async (_who, identifier, as, status) => {
      const id =
        identifier === identifiers.draft
          ? distributionIds.api
          : distributionIds.publishedApi
      const response = await checked(remove(identifier, id, { as }), REMOVE)

      expect(response.statusCode).toBe(status)
      expect((await stored(identifier)).systemRevisionNumber).toBe(1)
    })

    test('a catalogue administrator can remove one', async () => {
      const response = await checked(
        remove(identifiers.draft, distributionIds.api, {
          as: users.administrator
        }),
        REMOVE
      )

      expect(response.statusCode).toBe(200)
      expect((await historyOf(identifiers.draft))[0].madeByRoleCode).toBe(
        'CATALOGUE_ADMINISTRATOR'
      )
    })
  })
})
