import { Long } from 'mongodb'

import { collectionNames } from '#/database/collection-names.js'
import { todayInLondon } from '#/repositories/business-dates.js'
import { idFromText } from '#/repositories/ids.js'
import {
  LIST_ADDRESS,
  READ,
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
  API_NAME,
  BROKER,
  distributionCatalogue,
  distributionsAddress,
  identifiers,
  insertLinkedRecords,
  link,
  newDistributionDocument,
  operations
} from '#test/helpers/distributions.js'
import { expectResponseToMatchOpenApi } from '#test/helpers/openapi.js'

vi.mock('@defra/hapi-auth-oidc', async () =>
  (await import('#test/helpers/web-identity.js')).hapiAuthOidcStandIn()
)

const ADD = operations.add
const NEW_NAME = 'Example CSV download'
const MAX_DISTRIBUTIONS = 50

function bodyOf(response) {
  return JSON.parse(response.payload)
}

function codesOf(response) {
  return bodyOf(response).errors.map(({ code }) => code)
}

function errorsOf(response) {
  return bodyOf(response).errors.map(({ code, source }) => [
    code,
    source?.pointer
  ])
}

function named(name = NEW_NAME, attributes = {}, relationships) {
  return newDistributionDocument({
    attributes: { name, ...attributes },
    relationships
  })
}

describe('#data assets: add a distribution (S18 to S24)', () => {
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

  function add(identifier, payload, options = {}) {
    const { as = users.steward, ifMatch = '"1"' } = options
    return send({
      ...ADD,
      url: distributionsAddress(identifier),
      as,
      payload,
      headers: ifMatch === null ? {} : { 'if-match': ifMatch }
    })
  }

  async function added(identifier, payload, options) {
    const response = await add(identifier, payload, options)
    expect(response.statusCode).toBe(201)
    await expectResponseToMatchOpenApi(response, ADD)
    return response
  }

  async function refused(identifier, payload, options) {
    const response = await add(identifier, payload, options)
    await expectResponseToMatchOpenApi(response, ADD)
    return response
  }

  function stored(identifier) {
    return server.db
      .collection(collectionNames.dataAssets)
      .findOne({ identifier })
  }

  async function namesOf(identifier) {
    const { distributions = [] } = await stored(identifier)
    return distributions.map(({ name }) => name)
  }

  async function historyOf(identifier) {
    const { _id } = await stored(identifier)
    return server.db
      .collection(collectionNames.dataAssetChanges)
      .find({ dataAssetId: _id }, { sort: { systemCreatedDateTime: 1 } })
      .toArray()
  }

  async function storedDistribution(identifier, name) {
    const { distributions } = await stored(identifier)
    return distributions.find((distribution) => distribution.name === name)
  }

  describe('S18: Record a Distribution', () => {
    test('201 with the distribution, meta.returnedToDraft, the data asset’s new ETag and no Location header', async () => {
      const response = await added(
        identifiers.draft,
        named(`  ${NEW_NAME} `, {
          description: 'Example movements as a CSV file',
          downloadReference: 'https://files.example.gov.uk/movements.csv',
          byteSizeQuantity: 2_500_000,
          versionNumber: '1.0'
        })
      )

      expect(response.headers.etag).toBe('"2"')
      expect(response.headers.location).toBeUndefined()
      expect(bodyOf(response)).toEqual({
        data: {
          type: 'distributions',
          id: expect.stringMatching(/^[\da-f-]{36}$/),
          attributes: {
            name: NEW_NAME,
            description: 'Example movements as a CSV file',
            downloadReference: 'https://files.example.gov.uk/movements.csv',
            byteSizeQuantity: 2_500_000,
            versionNumber: '1.0'
          },
          relationships: {}
        },
        meta: { returnedToDraft: false }
      })
      const saved = await stored(identifiers.draft)
      expect(saved.metadataDate).toEqual(todayInLondon(new Date()))
      expect(saved.systemRevisionNumber).toBe(2)
      expect(saved.distributions.at(-1)._id.toHexString()).toBe(
        bodyOf(response).data.id
      )
    })

    test('only its name is needed to save, and a link sent as null is left out', async () => {
      const response = await added(
        identifiers.draft,
        named(NEW_NAME, {}, { licence: link('licences', null) })
      )

      expect(bodyOf(response).data.attributes).toEqual({ name: NEW_NAME })
      const distribution = await storedDistribution(identifiers.draft, NEW_NAME)
      expect(Object.keys(distribution)).toEqual(['_id', 'name'])
    })

    test('is a material change: one CHANGED history entry with the distribution’s ID and name, an audit event and one log line, never its name', async () => {
      const { data } = bodyOf(await added(identifiers.draft, named()))

      const [entry] = await historyOf(identifiers.draft)
      expect(entry).toMatchObject({
        changeTypeCode: 'CHANGED',
        madeByRoleCode: 'DATA_STEWARD',
        systemCreatedByUserId: users.steward.oid,
        attributeChanges: [],
        itemChanges: [
          {
            memberName: 'distributions',
            changeKindCode: 'ADDED',
            itemName: NEW_NAME
          }
        ]
      })
      expect(entry.itemChanges[0].itemId.toHexString()).toBe(data.id)
      expect(auditEventsIn(lines)).toEqual([
        expect.objectContaining({
          event: expect.objectContaining({ action: 'distribution-added' }),
          user: { id: users.steward.oid, roles: ['DATA_STEWARD'] },
          dataAsset: { id: identifiers.draft },
          distribution: { id: data.id },
          change: { memberNames: ['distributions'] }
        })
      ])
      expect(logLinesIn(lines, 'Distribution added')).toEqual([
        expect.objectContaining({
          dataAsset: { id: identifiers.draft },
          distribution: { id: data.id }
        })
      ])
      expect(lines.join('\n')).not.toContain(NEW_NAME)
    })

    test('Q41: adding one to a published data asset sends it back to Draft', async () => {
      const response = await added(identifiers.published, named())

      expect(bodyOf(response).meta).toEqual({ returnedToDraft: true })
      expect((await stored(identifiers.published)).publicationStateCode).toBe(
        'DRAFT'
      )
      expect(
        (await historyOf(identifiers.published)).map(
          ({ changeTypeCode }) => changeTypeCode
        )
      ).toEqual(['CHANGED', 'RETURNED_TO_DRAFT'])
      expect(auditEventsIn(lines)[0].change.memberNames).toEqual([
        'distributions',
        'publicationState'
      ])
    })

    test('a data asset’s first distribution', async () => {
      await added(identifiers.emptyDraft, named())

      expect(await namesOf(identifiers.emptyDraft)).toEqual([NEW_NAME])
    })

    test('A Data Asset may have several Distributions', async () => {
      await added(identifiers.draft, named())

      expect(await namesOf(identifiers.draft)).toEqual([
        API_NAME,
        'Example movements stream',
        NEW_NAME
      ])
    })

    test('a catalogue administrator can add one, acting as an administrator', async () => {
      await added(identifiers.published, named(), { as: users.administrator })

      expect((await historyOf(identifiers.published))[0].madeByRoleCode).toBe(
        'CATALOGUE_ADMINISTRATOR'
      )
    })
  })

  describe('S18: names', () => {
    test.each([
      ['the same name', API_NAME],
      ['the name in other case', 'EXAMPLE api'],
      ['the name with spaces around it', `  ${API_NAME}  `]
    ])(
      'Distribution names are unique within a Data Asset, ignoring case: %s gets 409 DISTRIBUTION_NAME_IN_USE, nothing created',
      async (_scenario, name) => {
        const response = await refused(identifiers.draft, named(name))

        expect(response.statusCode).toBe(409)
        expect(errorsOf(response)).toEqual([
          ['DISTRIBUTION_NAME_IN_USE', '/data/attributes/name']
        ])
        expect(await namesOf(identifiers.draft)).toHaveLength(2)
      }
    )

    test('Different Data Assets can use the same Distribution name', async () => {
      await added(identifiers.published, named(API_NAME))

      expect(await namesOf(identifiers.published)).toContain(API_NAME)
      expect(await namesOf(identifiers.otherDraft)).toEqual([API_NAME])
    })

    test.each([
      ['no name', { description: 'Example' }],
      ['a blank name', { name: '   ' }]
    ])(
      'Reject a Distribution missing a mandatory attribute: %s gets 400 REQUIRED',
      async (_scenario, attributes) => {
        const response = await refused(
          identifiers.draft,
          newDistributionDocument({ attributes })
        )

        expect(response.statusCode).toBe(400)
        expect(errorsOf(response)).toEqual([
          ['REQUIRED', '/data/attributes/name']
        ])
      }
    )

    test('Reject a Distribution missing a mandatory attribute: a Data Asset Identifier that doesn’t exist gets 404 NOT_FOUND', async () => {
      const response = await refused('DA9ZZZZ', named())

      expect(response.statusCode).toBe(404)
      expect(codesOf(response)).toEqual(['NOT_FOUND'])
    })
  })

  describe('S18: References must be valid URIs (BQ24)', () => {
    test.each([
      ['accessReference', 'javascript:alert(1)'],
      ['accessReference', 'sftp://files.example.gov.uk/movements'],
      ['accessReference', 'ftp://files.example.gov.uk/movements'],
      ['accessReference', BROKER],
      ['accessReference', 'not an address'],
      ['downloadReference', 'javascript:alert(1)'],
      ['downloadReference', 'sftp://files.example.gov.uk/movements.csv'],
      ['downloadReference', 'https://files.example.gov.uk/a b.csv'],
      ['brokerReference', 'javascript:alert(1)'],
      ['brokerReference', 'sftp://broker.example.gov.uk'],
      ['brokerReference', 'nats://broker.example.gov.uk'],
      ['brokerReference', 'broker.example.gov.uk']
    ])('%s %j gets 400 INVALID_URI', async (member, address) => {
      const response = await refused(
        identifiers.draft,
        named(NEW_NAME, { [member]: address })
      )

      expect(response.statusCode).toBe(400)
      expect(errorsOf(response)).toEqual([
        ['INVALID_URI', `/data/attributes/${member}`]
      ])
      expect(await namesOf(identifiers.draft)).toHaveLength(2)
    })

    test.each([
      ['accessReference', 'http://api.example.gov.uk/movements'],
      ['downloadReference', 'http://files.example.gov.uk/movements.csv']
    ])('an http %s is saved', async (member, address) => {
      await added(identifiers.draft, named(NEW_NAME, { [member]: address }))

      expect(
        (await storedDistribution(identifiers.draft, NEW_NAME))[member]
      ).toBe(address)
    })
  })

  describe('S18: Record event-stream connection details', () => {
    test.each([
      ['S18’s own example', BROKER],
      ['amqp', 'amqp://broker.example.gov.uk:5672'],
      ['mqtts', 'mqtts://broker.example.gov.uk:8883'],
      ['mqtt', 'mqtt://broker.example.gov.uk'],
      ['kafka', 'kafka://broker.example.gov.uk:9092'],
      ['https', 'https://broker.example.gov.uk/events'],
      ['http', 'http://broker.example.gov.uk/events']
    ])(
      'a broker reference with %s is saved with its topic, and shown as text',
      async (_scheme, brokerReference) => {
        const response = await added(
          identifiers.draft,
          named(
            NEW_NAME,
            { brokerReference, topicName: 'example.movements.v2' },
            { distributionType: link('distributionTypes', 'EVENT_STREAM') }
          )
        )

        expect(bodyOf(response).data.attributes).toMatchObject({
          brokerReference,
          topicName: 'example.movements.v2'
        })
        expect(
          await storedDistribution(identifiers.draft, NEW_NAME)
        ).toMatchObject({
          brokerReference,
          distributionTypeCode: 'EVENT_STREAM'
        })
      }
    )
  })

  describe('S18: Byte size', () => {
    test('Byte size cannot be negative: 400 NEGATIVE_BYTE_SIZE', async () => {
      const response = await refused(
        identifiers.draft,
        named(NEW_NAME, { byteSizeQuantity: -1 })
      )

      expect(response.statusCode).toBe(400)
      expect(bodyOf(response).errors).toEqual([
        expect.objectContaining({
          code: 'NEGATIVE_BYTE_SIZE',
          detail: 'The byte size cannot be negative',
          source: { pointer: '/data/attributes/byteSizeQuantity' }
        })
      ])
    })

    test.each([
      ['a decimal size', 2.5],
      ['a size sent as text', '1024'],
      ['a size too large to hold exactly', 2 ** 53]
    ])('%s gets 400 INVALID_FORMAT', async (_scenario, byteSizeQuantity) => {
      const response = await refused(
        identifiers.draft,
        named(NEW_NAME, { byteSizeQuantity })
      )

      expect(response.statusCode).toBe(400)
      expect(codesOf(response)).toEqual(['INVALID_FORMAT'])
    })

    test('1024 is saved as an int', async () => {
      await added(
        identifiers.draft,
        named(NEW_NAME, { byteSizeQuantity: 1024 })
      )

      const { byteSizeQuantity } = await server.db
        .collection(collectionNames.dataAssets)
        .findOne(
          { identifier: identifiers.draft },
          { promoteValues: false, projection: { distributions: 1 } }
        )
        .then(({ distributions }) => distributions.at(-1))
      expect(byteSizeQuantity._bsontype).toBe('Int32')
      expect(byteSizeQuantity.valueOf()).toBe(1024)
    })

    test('a file over 2 GB is saved as a BSON long, and read back as a whole number', async () => {
      const size = 5_000_000_000
      await added(
        identifiers.draft,
        named(NEW_NAME, { byteSizeQuantity: size })
      )

      const document = await server.db
        .collection(collectionNames.dataAssets)
        .findOne({ identifier: identifiers.draft }, { promoteLongs: false })
      expect(document.distributions.at(-1).byteSizeQuantity).toEqual(
        Long.fromNumber(size)
      )
      const read = await send({
        ...READ,
        url: `${LIST_ADDRESS}/${identifiers.draft}?include=distributions`,
        as: users.steward
      })
      expect(
        bodyOf(read).included.find(
          ({ attributes }) => attributes.name === NEW_NAME
        ).attributes.byteSizeQuantity
      ).toBe(size)
    })

    test('the largest size JavaScript holds exactly is saved', async () => {
      await added(
        identifiers.draft,
        named(NEW_NAME, { byteSizeQuantity: Number.MAX_SAFE_INTEGER })
      )

      expect(
        (await storedDistribution(identifiers.draft, NEW_NAME)).byteSizeQuantity
      ).toBe(Number.MAX_SAFE_INTEGER)
    })
  })

  test('text that is too long gets 400 TOO_LONG for each member, at once', async () => {
    const response = await refused(
      identifiers.draft,
      named('x'.repeat(201), {
        description: 'x'.repeat(2001),
        accessReference: `https://api.example.gov.uk/${'x'.repeat(2049 - 27)}`,
        topicName: 'x'.repeat(201),
        versionNumber: 'x'.repeat(201)
      })
    )

    expect(response.statusCode).toBe(400)
    expect(errorsOf(response)).toEqual([
      ['TOO_LONG', '/data/attributes/name'],
      ['TOO_LONG', '/data/attributes/description'],
      ['TOO_LONG', '/data/attributes/accessReference'],
      ['TOO_LONG', '/data/attributes/topicName'],
      ['TOO_LONG', '/data/attributes/versionNumber']
    ])
  })

  describe('S19 to S23: Set the value', () => {
    test.each([
      ['distributionType', 'distributionTypes', 'API'],
      ['distributionType', 'distributionTypes', 'EVENT_STREAM'],
      ['distributionType', 'distributionTypes', 'DOWNLOAD'],
      ['distributionType', 'distributionTypes', 'FILE'],
      ['distributionType', 'distributionTypes', 'DATABASE_VIEW'],
      ['accessMethod', 'accessMethods', 'REST_API'],
      ['accessMethod', 'accessMethods', 'EVENT_BUS'],
      ['accessMethod', 'accessMethods', 'DOWNLOAD'],
      ['accessMethod', 'accessMethods', 'DATABASE_QUERY_TOOL'],
      ['accessMethod', 'accessMethods', 'FILE_TRANSFER'],
      ['distributionFormat', 'distributionFormats', 'JSON'],
      ['distributionFormat', 'distributionFormats', 'JSON_CLOUDEVENTS'],
      ['distributionFormat', 'distributionFormats', 'CSV'],
      ['distributionFormat', 'distributionFormats', 'XML'],
      ['distributionFormat', 'distributionFormats', 'PARQUET'],
      ['distributionFormat', 'distributionFormats', 'AVRO'],
      ['distributionFormat', 'distributionFormats', 'HARD_COPY'],
      ['authenticationMethod', 'authenticationMethods', 'OAUTH2'],
      ['authenticationMethod', 'authenticationMethods', 'API_KEY'],
      ['authenticationMethod', 'authenticationMethods', 'MUTUAL_TLS'],
      ['authenticationMethod', 'authenticationMethods', 'BASIC'],
      ['authenticationMethod', 'authenticationMethods', 'NONE'],
      ['licence', 'licences', 'OGL'],
      ['licence', 'licences', 'MOU'],
      ['licence', 'licences', 'OTHER'],
      ['licence', 'licences', 'RESTRICTED'],
      ['licence', 'licences', 'NOT_APPLICABLE']
    ])('%s %s %s', async (name, type, code) => {
      const response = await added(
        identifiers.draft,
        named(NEW_NAME, {}, { [name]: link(type, code) })
      )

      expect(bodyOf(response).data.relationships).toEqual({
        [name]: link(type, code)
      })
    })

    test('Reject an unknown value (EMAIL, FAX, PDF, PASSWORD_ONLY, CC_BY): 404 UNKNOWN_CODE for each, at once, in the stories’ words', async () => {
      const response = await refused(
        identifiers.draft,
        named(
          NEW_NAME,
          {},
          {
            distributionType: link('distributionTypes', 'EMAIL'),
            accessMethod: link('accessMethods', 'FAX'),
            distributionFormat: link('distributionFormats', 'PDF'),
            authenticationMethod: link(
              'authenticationMethods',
              'PASSWORD_ONLY'
            ),
            licence: link('licences', 'CC_BY')
          }
        )
      )

      expect(response.statusCode).toBe(404)
      expect(
        bodyOf(response).errors.map(({ code, detail, source }) => [
          code,
          detail,
          source.pointer
        ])
      ).toEqual([
        [
          'UNKNOWN_CODE',
          '"EMAIL" is not a recognised Distribution Type',
          '/data/relationships/distributionType'
        ],
        [
          'UNKNOWN_CODE',
          '"FAX" is not a recognised Access Method',
          '/data/relationships/accessMethod'
        ],
        [
          'UNKNOWN_CODE',
          '"PDF" is not a recognised Distribution Format',
          '/data/relationships/distributionFormat'
        ],
        [
          'UNKNOWN_CODE',
          '"PASSWORD_ONLY" is not a recognised Authentication Method',
          '/data/relationships/authenticationMethod'
        ],
        [
          'UNKNOWN_CODE',
          '"CC_BY" is not a recognised Licence',
          '/data/relationships/licence'
        ]
      ])
      expect(await namesOf(identifiers.draft)).toHaveLength(2)
    })

    test('a linkage of the wrong type gets 400 INVALID_FORMAT', async () => {
      const response = await refused(
        identifiers.draft,
        named(NEW_NAME, {}, { licence: link('distributionFormats', 'OGL') })
      )

      expect(response.statusCode).toBe(400)
      expect(codesOf(response)).toEqual(['INVALID_FORMAT'])
    })
  })

  describe('S24: data services', () => {
    test('Link a Distribution to a Data Service', async () => {
      const response = await added(
        identifiers.draft,
        named(
          NEW_NAME,
          {},
          { dataService: link('dataServices', seeded.records.dataService) }
        )
      )

      expect(bodyOf(response).data.relationships).toEqual({
        dataService: link('dataServices', seeded.records.dataService)
      })
      expect(
        (await storedDistribution(identifiers.draft, NEW_NAME)).dataServiceId
      ).toEqual(idFromText(seeded.records.dataService))
    })

    test('Add a Data Service while recording a Distribution, then include it with the data asset', async () => {
      const service = await send({
        method: 'POST',
        url: '/v1/data-services',
        as: users.steward,
        payload: {
          data: {
            type: 'dataServices',
            attributes: {
              titleName: 'Example new service for a distribution',
              endpointReference: 'https://api.example.gov.uk/new-service'
            }
          }
        }
      })
      const { id } = bodyOf(service).data

      await added(
        identifiers.draft,
        named(NEW_NAME, {}, { dataService: link('dataServices', id) })
      )

      const read = await send({
        ...READ,
        url: `${LIST_ADDRESS}/${identifiers.draft}?include=distributions.dataService`,
        as: users.steward
      })
      expect(
        bodyOf(read).included.find(({ type }) => type === 'dataServices')
      ).toMatchObject({
        id,
        attributes: { titleName: 'Example new service for a distribution' }
      })
    })

    test('One Data Service may deliver several Distributions', async () => {
      const dataService = link('dataServices', seeded.records.dataService)
      await added(identifiers.draft, named('Example one', {}, { dataService }))

      await added(
        identifiers.draft,
        named('Example two', {}, { dataService }),
        {
          ifMatch: '"2"'
        }
      )

      const { distributions } = await stored(identifiers.draft)
      expect(
        distributions.filter(({ dataServiceId }) => dataServiceId).length
      ).toBe(2)
    })

    test('A Distribution need not have a Data Service', async () => {
      await added(identifiers.draft, named())

      expect(
        await storedDistribution(identifiers.draft, NEW_NAME)
      ).not.toHaveProperty('dataServiceId')
    })

    test.each([
      [
        'a data service that doesn’t exist',
        '00000000-0000-4000-8000-0000000005ff'
      ],
      ['an ID that isn’t one', 'Example Movements Service']
    ])('%s gets 404 UNKNOWN_DATA_SERVICE', async (_scenario, id) => {
      const response = await refused(
        identifiers.draft,
        named(NEW_NAME, {}, { dataService: link('dataServices', id) })
      )

      expect(response.statusCode).toBe(404)
      expect(errorsOf(response)).toEqual([
        ['UNKNOWN_DATA_SERVICE', '/data/relationships/dataService']
      ])
    })
  })

  test('A8: a full list of distributions gets 409 LIST_FULL, with the live limit', async () => {
    await server.db.collection(collectionNames.dataAssets).updateOne(
      { identifier: identifiers.draft },
      {
        $set: {
          distributions: Array.from({ length: MAX_DISTRIBUTIONS }, (_, n) => ({
            _id: idFromText(
              `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
            ),
            name: `Example ${n}`
          }))
        }
      }
    )

    const response = await refused(identifiers.draft, named())

    expect(response.statusCode).toBe(409)
    expect(bodyOf(response).errors).toEqual([
      expect.objectContaining({
        code: 'LIST_FULL',
        detail: 'A data asset can have up to 50 distributions'
      })
    ])
    expect(await namesOf(identifiers.draft)).toHaveLength(MAX_DISTRIBUTIONS)
  })

  describe('the data asset’s state', () => {
    test('follow-up (d), BQ14: a deprecated data asset can’t gain a distribution, even a complete one: 409 DEPRECATED_CANNOT_ADD_DISTRIBUTION', async () => {
      const response = await refused(
        identifiers.deprecated,
        named(
          NEW_NAME,
          { accessReference: 'https://api.example.gov.uk/other' },
          {
            distributionType: link('distributionTypes', 'API'),
            accessMethod: link('accessMethods', 'REST_API'),
            distributionFormat: link('distributionFormats', 'JSON'),
            authenticationMethod: link('authenticationMethods', 'NONE'),
            licence: link('licences', 'OGL')
          }
        )
      )

      expect(response.statusCode).toBe(409)
      expect(bodyOf(response).errors).toEqual([
        expect.objectContaining({
          code: 'DEPRECATED_CANNOT_ADD_DISTRIBUTION',
          detail: 'You cannot add a distribution to a deprecated data asset.'
        })
      ])
      const saved = await stored(identifiers.deprecated)
      expect(saved.distributions).toHaveLength(1)
      expect(saved.systemRevisionNumber).toBe(1)
      expect(saved.publicationStateCode).toBe('DEPRECATED')
      expect(await historyOf(identifiers.deprecated)).toEqual([])
      expect(auditEventsIn(lines)).toEqual([])
    })

    test('a retired data asset can’t change: 409 RETIRED_IS_READ_ONLY', async () => {
      const response = await refused(identifiers.retired, named())

      expect(response.statusCode).toBe(409)
      expect(codesOf(response)).toEqual(['RETIRED_IS_READ_ONLY'])
    })
  })

  describe('who can add a distribution (rules, section 2)', () => {
    test('a request with no token gets 401', async () => {
      const response = await refused(identifiers.draft, named(), { as: null })

      expect(response.statusCode).toBe(401)
    })

    test.each([
      ['a catalogue user', users.catalogueUser],
      ['a user with only the DataOwner role (Q40, BQ9)', users.dataOwnerOnly]
    ])('%s gets 403 FORBIDDEN, and nothing is saved', async (_who, as) => {
      const response = await refused(identifiers.published, named(), { as })

      expect(response.statusCode).toBe(403)
      expect(codesOf(response)).toEqual(['FORBIDDEN'])
      expect((await stored(identifiers.published)).systemRevisionNumber).toBe(1)
    })

    test('its Data Owner, who isn’t a Data Steward of it, gets 403 for a published one and 404 for a draft', async () => {
      const published = await refused(identifiers.published, named(), {
        as: users.owner
      })
      const draft = await refused(identifiers.draft, named(), {
        as: users.owner
      })

      expect(published.statusCode).toBe(403)
      expect(draft.statusCode).toBe(404)
    })

    test('a data steward who doesn’t manage it gets 403 for a published one and 404 for a draft, even with a body that isn’t valid', async () => {
      const published = await refused(
        identifiers.published,
        newDistributionDocument({ attributes: { colour: 'red' } }),
        { as: users.otherSteward }
      )
      const draft = await refused(identifiers.draft, named(), {
        as: users.otherSteward
      })

      expect(published.statusCode).toBe(403)
      expect(codesOf(published)).toEqual(['FORBIDDEN'])
      expect(draft.statusCode).toBe(404)
      expect(codesOf(draft)).toEqual(['NOT_FOUND'])
    })
  })

  describe('revisions and the request', () => {
    test('without If-Match it gets 428 REVISION_REQUIRED, and with an old one 412 REVISION_MISMATCH', async () => {
      const missing = await refused(identifiers.draft, named(), {
        ifMatch: null
      })
      const old = await refused(identifiers.draft, named(), { ifMatch: '"7"' })

      expect(missing.statusCode).toBe(428)
      expect(codesOf(missing)).toEqual(['REVISION_REQUIRED'])
      expect(old.statusCode).toBe(412)
      expect(codesOf(old)).toEqual(['REVISION_MISMATCH'])
      expect(await namesOf(identifiers.draft)).toHaveLength(2)
    })

    test('BD7: 2 distributions added at once against the same revision: only one is saved', async () => {
      const responses = await Promise.all([
        add(identifiers.draft, named('Example one')),
        add(identifiers.draft, named('Example two'))
      ])

      expect(responses.map(({ statusCode }) => statusCode).sort()).toEqual([
        201, 412
      ])
      expect(await namesOf(identifiers.draft)).toHaveLength(3)
    })

    test('a body of another type gets 409 ID_MISMATCH, an id 403 READ_ONLY, and an unknown member 400 UNKNOWN_MEMBER', async () => {
      const otherType = await refused(identifiers.draft, {
        data: { ...named().data, type: 'dataAssetRelationships' }
      })
      const withId = await refused(
        identifiers.draft,
        newDistributionDocument({
          attributes: { name: NEW_NAME },
          data: { id: '00000000-0000-4000-8000-000000000699' }
        })
      )
      const unknown = await refused(
        identifiers.draft,
        named(NEW_NAME, { serviceType: 'REST API' })
      )

      expect(otherType.statusCode).toBe(409)
      expect(codesOf(otherType)).toEqual(['ID_MISMATCH'])
      expect(withId.statusCode).toBe(403)
      expect(codesOf(withId)).toEqual(['READ_ONLY'])
      expect(unknown.statusCode).toBe(400)
      expect(codesOf(unknown)).toEqual(['UNKNOWN_MEMBER'])
      expect(await namesOf(identifiers.draft)).toHaveLength(2)
    })
  })
})
