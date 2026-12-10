import { collectionNames } from '#/database/collection-names.js'
import {
  auditEventsIn,
  captureStdout,
  logLinesIn,
  seedOrganisationAndPeople,
  sender,
  startDataAssetServer,
  stopDataAssetServer,
  users
} from '#test/helpers/data-assets.js'
import { expectResponseToMatchOpenApi } from '#test/helpers/openapi.js'

vi.mock('@defra/hapi-auth-oidc', async () =>
  (await import('#test/helpers/web-identity.js')).hapiAuthOidcStandIn()
)

const ADDRESS = '/v1/data-services'
const LIST = Object.freeze({ method: 'GET', path: ADDRESS })
const CREATE = Object.freeze({ method: 'POST', path: ADDRESS })
const TITLE = 'Example Movements Service'
const DESCRIPTION = 'An example service that publishes movement events'
const ENDPOINT = 'https://api.example.gov.uk/movements-service'
const ENDPOINT_POINTER = '/data/attributes/endpointReference'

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

function dataServiceDocument({
  attributes = { titleName: TITLE, endpointReference: ENDPOINT },
  data = {}
} = {}) {
  return { data: { type: 'dataServices', attributes, ...data } }
}

describe('#data services (S24)', () => {
  let server
  let send
  let lines

  beforeAll(async () => {
    let stub
    ;({ server, stub } = await startDataAssetServer())
    send = sender(server)
    await seedOrganisationAndPeople(server.db, stub)
  })

  beforeEach(async () => {
    await server.db.collection(collectionNames.dataServices).deleteMany({})
    lines = captureStdout()
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  afterAll(async () => {
    await stopDataAssetServer(server)
  })

  function create(payload = dataServiceDocument(), as = users.steward) {
    return send({ ...CREATE, url: ADDRESS, as, payload })
  }

  async function refused(payload, as) {
    const response = await create(payload, as)
    await expectResponseToMatchOpenApi(response, CREATE)
    return response
  }

  function stored() {
    return server.db.collection(collectionNames.dataServices).find({}).toArray()
  }

  describe('S24: Record a Data Service', () => {
    test('a data steward adds one with its title, description and endpoint: 201, with no Location header', async () => {
      const response = await create(
        dataServiceDocument({
          attributes: {
            titleName: `  ${TITLE} `,
            description: DESCRIPTION,
            endpointReference: ENDPOINT
          }
        })
      )

      expect(response.statusCode).toBe(201)
      await expectResponseToMatchOpenApi(response, CREATE)
      expect(response.headers.location).toBeUndefined()
      expect(bodyOf(response)).toEqual({
        data: {
          type: 'dataServices',
          id: expect.stringMatching(/^[\da-f-]{36}$/),
          attributes: {
            titleName: TITLE,
            description: DESCRIPTION,
            endpointReference: ENDPOINT
          },
          meta: {
            systemCreatedDateTime: expect.any(String),
            systemUpdatedDateTime: expect.any(String),
            systemRevisionNumber: 1
          }
        }
      })
      const [document] = await stored()
      expect(document.systemCreatedByUserId).toBe(users.steward.oid)
    })

    test('its description is optional, and blank text counts as none', async () => {
      const response = await create(
        dataServiceDocument({
          attributes: {
            titleName: TITLE,
            description: '   ',
            endpointReference: ENDPOINT
          }
        })
      )

      expect(response.statusCode).toBe(201)
      expect(bodyOf(response).data.attributes).toEqual({
        titleName: TITLE,
        endpointReference: ENDPOINT
      })
      const [document] = await stored()
      expect(document).not.toHaveProperty('description')
    })

    test('LDATSPR-69: its endpoint is optional: one with only a title is saved, with no endpoint shown or stored, and is listed', async () => {
      const response = await create(
        dataServiceDocument({ attributes: { titleName: TITLE } })
      )

      expect(response.statusCode).toBe(201)
      await expectResponseToMatchOpenApi(response, CREATE)
      expect(bodyOf(response).data.attributes).toEqual({ titleName: TITLE })
      const [document] = await stored()
      expect(document).not.toHaveProperty('endpointReference')

      const listed = await send({ ...LIST, url: ADDRESS, as: users.steward })
      expect(listed.statusCode).toBe(200)
      await expectResponseToMatchOpenApi(listed, LIST)
      expect(bodyOf(listed).data.map(({ attributes }) => attributes)).toEqual([
        { titleName: TITLE }
      ])
    })

    test('a blank endpoint counts as none', async () => {
      const response = await create(
        dataServiceDocument({
          attributes: { titleName: TITLE, endpointReference: '   ' }
        })
      )

      expect(response.statusCode).toBe(201)
      expect(bodyOf(response).data.attributes).toEqual({ titleName: TITLE })
      const [document] = await stored()
      expect(document).not.toHaveProperty('endpointReference')
    })

    test('BQ24: an http endpoint is saved', async () => {
      const response = await create(
        dataServiceDocument({
          attributes: {
            titleName: TITLE,
            endpointReference: 'http://api.example.gov.uk/movements'
          }
        })
      )

      expect(response.statusCode).toBe(201)
    })

    test('sends one audit event and logs one line, with its ID and the role, never its title or endpoint', async () => {
      const { data } = bodyOf(await create())

      expect(auditEventsIn(lines)).toEqual([
        expect.objectContaining({
          event: expect.objectContaining({ action: 'data-service-added' }),
          user: { id: users.steward.oid, roles: ['DATA_STEWARD'] },
          dataService: { id: data.id }
        })
      ])
      expect(logLinesIn(lines, 'Data service added')).toHaveLength(1)
      expect(lines.join('\n')).not.toContain(TITLE)
      expect(lines.join('\n')).not.toContain(ENDPOINT)
    })

    test('a catalogue administrator can add one', async () => {
      const response = await create(dataServiceDocument(), users.administrator)

      expect(response.statusCode).toBe(201)
      expect(auditEventsIn(lines)[0].user.roles).toEqual([
        'CATALOGUE_ADMINISTRATOR'
      ])
    })

    test('S24: Data Service title names are unique, ignoring case: 409 TITLE_NAME_IN_USE', async () => {
      await create()

      const response = await refused(
        dataServiceDocument({
          attributes: {
            titleName: TITLE.toUpperCase(),
            endpointReference: 'https://api.example.gov.uk/other'
          }
        })
      )

      expect(response.statusCode).toBe(409)
      expect(errorsOf(response)).toEqual([
        ['TITLE_NAME_IN_USE', '/data/attributes/titleName']
      ])
      expect(await stored()).toHaveLength(1)
    })

    test('2 people adding the same title at once: one is saved, the other gets 409', async () => {
      const responses = await Promise.all([
        create(),
        create(
          dataServiceDocument({
            attributes: {
              titleName: TITLE.toLowerCase(),
              endpointReference: ENDPOINT
            }
          })
        )
      ])

      expect(responses.map(({ statusCode }) => statusCode).sort()).toEqual([
        201, 409
      ])
      expect(await stored()).toHaveLength(1)
    })
  })

  describe('a data service that can’t be recorded', () => {
    test('A10: its title is needed to save: 400 REQUIRED, and nothing is saved', async () => {
      const response = await refused(
        dataServiceDocument({ attributes: { description: DESCRIPTION } })
      )

      expect(response.statusCode).toBe(400)
      expect(errorsOf(response)).toEqual([
        ['REQUIRED', '/data/attributes/titleName']
      ])
      expect(await stored()).toHaveLength(0)
    })

    test('a blank title is missing: 400 REQUIRED', async () => {
      const response = await refused(
        dataServiceDocument({
          attributes: { titleName: '  ', endpointReference: ENDPOINT }
        })
      )

      expect(response.statusCode).toBe(400)
      expect(codesOf(response)).toEqual(['REQUIRED'])
    })

    test.each([
      ['a malformed address', 'not an address'],
      ['a javascript: address', 'javascript:alert(1)'],
      ['an sftp address', 'sftp://files.example.gov.uk/movements'],
      ['an ftp address', 'ftp://files.example.gov.uk/movements'],
      ['an amqps address', 'amqps://broker.example.gov.uk'],
      ['an address with a space', 'https://api.example.gov.uk/move ments'],
      ['an address with a user name', 'https://user@api.example.gov.uk/']
    ])(
      'S24: Reject a malformed endpoint (BQ24): %s gets 400 INVALID_URI',
      async (_scenario, endpointReference) => {
        const response = await refused(
          dataServiceDocument({
            attributes: { titleName: TITLE, endpointReference }
          })
        )

        expect(response.statusCode).toBe(400)
        expect(errorsOf(response)).toEqual([['INVALID_URI', ENDPOINT_POINTER]])
        expect(await stored()).toHaveLength(0)
      }
    )

    test('S24: Reject text that is too long (title 201, description 2,001, endpoint 2,049): 400 TOO_LONG for each', async () => {
      const response = await refused(
        dataServiceDocument({
          attributes: {
            titleName: 'x'.repeat(201),
            description: 'x'.repeat(2001),
            endpointReference: `https://api.example.gov.uk/${'x'.repeat(2049 - 27)}`
          }
        })
      )

      expect(response.statusCode).toBe(400)
      expect(errorsOf(response)).toEqual([
        ['TOO_LONG', '/data/attributes/titleName'],
        ['TOO_LONG', '/data/attributes/description'],
        ['TOO_LONG', ENDPOINT_POINTER]
      ])
    })

    test('the longest title and endpoint are saved', async () => {
      const response = await create(
        dataServiceDocument({
          attributes: {
            titleName: 'x'.repeat(200),
            endpointReference: `https://api.example.gov.uk/${'x'.repeat(2048 - 27)}`
          }
        })
      )

      expect(response.statusCode).toBe(201)
      await expectResponseToMatchOpenApi(response, CREATE)
    })

    test('an unknown member gets 400 UNKNOWN_MEMBER: Service Type is dropped (Q33)', async () => {
      const response = await refused(
        dataServiceDocument({
          attributes: {
            titleName: TITLE,
            endpointReference: ENDPOINT,
            serviceType: 'REST API'
          }
        })
      )

      expect(response.statusCode).toBe(400)
      expect(codesOf(response)).toEqual(['UNKNOWN_MEMBER'])
    })

    test('a body of another type gets 409 ID_MISMATCH, and an id 403 READ_ONLY', async () => {
      const otherType = await refused({
        data: { ...dataServiceDocument().data, type: 'informationAssets' }
      })
      const withId = await refused(
        dataServiceDocument({
          data: { id: '00000000-0000-4000-8000-000000000501' }
        })
      )

      expect(otherType.statusCode).toBe(409)
      expect(codesOf(otherType)).toEqual(['ID_MISMATCH'])
      expect(withId.statusCode).toBe(403)
      expect(codesOf(withId)).toEqual(['READ_ONLY'])
      expect(await stored()).toHaveLength(0)
    })
  })

  describe('who can add a data service (rules, section 2)', () => {
    test('a request with no token gets 401', async () => {
      const response = await refused(dataServiceDocument(), null)

      expect(response.statusCode).toBe(401)
    })

    test.each([
      ['a catalogue user', users.catalogueUser],
      ['a user with only the DataOwner role', users.dataOwnerOnly]
    ])('%s gets 403 FORBIDDEN, and nothing is saved', async (_who, as) => {
      const response = await refused(dataServiceDocument(), as)

      expect(response.statusCode).toBe(403)
      expect(codesOf(response)).toEqual(['FORBIDDEN'])
      expect(await stored()).toHaveLength(0)
    })
  })

  describe('listing data services', () => {
    test('lists them by title A to Z, ignoring case, 10 a page', async () => {
      for (const titleName of ['Example b service', 'example A service']) {
        await create(
          dataServiceDocument({
            attributes: { titleName, endpointReference: ENDPOINT }
          })
        )
      }

      const response = await send({ ...LIST, url: ADDRESS, as: users.steward })

      expect(response.statusCode).toBe(200)
      await expectResponseToMatchOpenApi(response, LIST)
      const body = bodyOf(response)
      expect(body.data.map(({ attributes }) => attributes.titleName)).toEqual([
        'example A service',
        'Example b service'
      ])
      expect(body.meta).toEqual({
        total: 2,
        page: { number: 1, size: 10, totalPages: 1 }
      })
    })

    test('a catalogue administrator can list them, in pages', async () => {
      await create()

      const response = await send({
        ...LIST,
        url: `${ADDRESS}?page[number]=2&page[size]=1`,
        as: users.administrator
      })

      expect(response.statusCode).toBe(200)
      await expectResponseToMatchOpenApi(response, LIST)
      expect(bodyOf(response).data).toEqual([])
    })

    test('an unknown query parameter gets 400 INVALID_QUERY_PARAMETER', async () => {
      const response = await send({
        ...LIST,
        url: `${ADDRESS}?filter[search]=x`,
        as: users.steward
      })

      expect(response.statusCode).toBe(400)
      await expectResponseToMatchOpenApi(response, LIST)
    })

    test('a request with no token gets 401', async () => {
      const response = await send({ ...LIST, url: ADDRESS })

      expect(response.statusCode).toBe(401)
      await expectResponseToMatchOpenApi(response, LIST)
    })

    test.each([
      ['a catalogue user', users.catalogueUser],
      ['a user with only the DataOwner role', users.dataOwnerOnly]
    ])('%s gets 403 FORBIDDEN', async (_who, as) => {
      const response = await send({ ...LIST, url: ADDRESS, as })

      expect(response.statusCode).toBe(403)
      await expectResponseToMatchOpenApi(response, LIST)
    })
  })
})
