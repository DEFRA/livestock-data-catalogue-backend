import { randomUUID } from 'node:crypto'

import { audit } from '@defra/cdp-auditing'

import { roles } from '#/common/constants/roles.js'
import { collectionNames } from '#/database/collection-names.js'
import { idFromText } from '#/repositories/ids.js'
import {
  bearerHeaders,
  entraEnv,
  signAccessToken,
  testUser
} from '#test/helpers/access-tokens.js'
import {
  GRAPH_BASE_URL,
  never,
  serveEntraAndGraph
} from '#test/helpers/microsoft-graph-stub.js'
import { expectResponseToMatchOpenApi } from '#test/helpers/openapi.js'

vi.mock('@defra/hapi-auth-oidc', async () =>
  (await import('#test/helpers/web-identity.js')).hapiAuthOidcStandIn()
)
vi.mock('@defra/cdp-auditing', () => ({
  audit: vi.fn(),
  enableAuditing: vi.fn(),
  setAuditDestination: vi.fn()
}))

const JSON_API = 'application/vnd.api+json'
const LIMIT_FOR_TESTS = '10000'
const SHORT_TIMEOUT_MILLISECONDS = '50'
const ISO_DATE_TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/

const LIST_ADDRESS = '/v1/people'
const SEARCH_ADDRESS = '/v1/people/searches'
const ORGANISATIONS_ADDRESS = '/v1/organisations'
const UNKNOWN_ID = '00000000-0000-4000-8000-0000000000ff'

const ENTRA_OBJECT_ID_POINTER = '/data/attributes/entraObjectId'
const ORGANISATION_POINTER = '/data/relationships/organisation'

const LIST = { method: 'GET', path: LIST_ADDRESS }
const REGISTER = { method: 'POST', path: LIST_ADDRESS }
const SEARCH = { method: 'POST', path: SEARCH_ADDRESS }
const READ = { method: 'GET', path: '/v1/people/{personId}' }

// Made-up people in the stand-in directory
const OWNER_NAME = 'Example Owner'
const OWNER_EMAIL = 'example.owner@example.gov.uk'
const STEWARD_NAME = 'Example Steward'
const STEWARD_EMAIL = 'example.steward@example.gov.uk'

const otherUser = Object.freeze({ oid: '00000000-0000-4000-8000-000000000002' })

function addressOf(id) {
  return `${LIST_ADDRESS}/${id}`
}

function bodyOf(response) {
  return JSON.parse(response.payload)
}

function errorsOf(response) {
  return bodyOf(response).errors
}

function codesOf(response) {
  return errorsOf(response).map(({ code }) => code)
}

function newPerson(entraObjectId, organisationId) {
  return {
    type: 'people',
    attributes: { entraObjectId },
    relationships: {
      organisation: { data: { type: 'organisations', id: organisationId } }
    }
  }
}

function peopleSearch(searchText, type = 'peopleSearches') {
  return { data: { type, attributes: { searchText } } }
}

async function startServer(environment = {}) {
  vi.resetModules()
  for (const [name, value] of Object.entries({
    ...entraEnv,
    MONGO_DATABASE: `test-${randomUUID()}`,
    RATE_LIMIT_SEARCHES_PER_MINUTE: LIMIT_FOR_TESTS,
    RATE_LIMIT_CHANGES_PER_MINUTE: LIMIT_FOR_TESTS,
    MICROSOFT_GRAPH_TIMEOUT_MILLISECONDS: SHORT_TIMEOUT_MILLISECONDS,
    ENTRA_TOKEN_TIMEOUT_MILLISECONDS: SHORT_TIMEOUT_MILLISECONDS,
    ...environment
  })) {
    vi.stubEnv(name, value)
  }
  const stub = await serveEntraAndGraph()
  const { createServer } = await import('#/server.js')
  const server = await createServer()
  const logs = captureLogs(server)
  await server.initialize()
  return { server, stub, logs }
}

async function stopServer(server) {
  await server.db.dropDatabase()
  await server.stop({ timeout: 0 })
  vi.unstubAllEnvs()
  globalThis.fetchMock.resetMocks()
}

// Every line a request logs, at any level
function captureLogs(server) {
  const logs = []
  server.ext('onRequest', (request, h) => {
    for (const level of ['info', 'warn', 'error']) {
      vi.spyOn(request.logger, level).mockImplementation((...args) => {
        logs.push({ level, args })
      })
    }
    return h.continue
  })
  return logs
}

function auditEvents() {
  return audit.mock.calls.map(([event]) => event)
}

function sender(server) {
  return async function send({
    method,
    url,
    userRoles = [roles.administrator],
    user,
    payload,
    headers = {}
  }) {
    const authorization = user
      ? {
          authorization: `Bearer ${await signAccessToken({
            claims: { oid: user.oid, roles: userRoles }
          })}`
        }
      : userRoles && (await bearerHeaders(userRoles))

    return server.inject({
      method,
      url,
      headers: {
        accept: JSON_API,
        ...(payload !== undefined && { 'content-type': JSON_API }),
        ...authorization,
        ...headers
      },
      ...(payload !== undefined && { payload: JSON.stringify(payload) })
    })
  }
}

describe('#people', () => {
  let server
  let stub
  let logs
  let send
  // The organisations most tests register people in
  let organisation
  let otherOrganisation
  // Each test's made-up people, with Entra Object IDs of their own, so the
  // name cache never carries one test's people into another
  let ownerId
  let stewardId

  beforeAll(async () => {
    ;({ server, stub, logs } = await startServer())
    send = sender(server)
  })

  beforeEach(async () => {
    stub.reset()
    logs.length = 0
    ownerId = randomUUID()
    stewardId = randomUUID()
    stub.addUser(ownerId, OWNER_NAME, OWNER_EMAIL)
    stub.addUser(stewardId, STEWARD_NAME, STEWARD_EMAIL)
    organisation = await createOrganisation('Example Agency')
    otherOrganisation = await createOrganisation('Example Department')
    audit.mockClear()
  })

  afterEach(async () => {
    vi.restoreAllMocks()
    await Promise.all(
      [collectionNames.people, collectionNames.organisations].map((name) =>
        server.db.collection(name).deleteMany({})
      )
    )
  })

  afterAll(async () => {
    await stopServer(server)
  })

  async function createOrganisation(name) {
    const response = await send({
      method: 'POST',
      url: ORGANISATIONS_ADDRESS,
      payload: {
        data: {
          type: 'organisations',
          attributes: { name },
          relationships: {
            organisationType: {
              data: { type: 'organisationTypes', id: 'EXECUTIVE_AGENCY' }
            }
          }
        }
      }
    })
    expect(response.statusCode, name).toBe(201)
    return bodyOf(response).data
  }

  function register(data, options = {}) {
    return send({
      method: 'POST',
      url: LIST_ADDRESS,
      payload: { data },
      ...options
    })
  }

  async function registered(entraObjectId, organisationId = organisation.id) {
    const response = await register(newPerson(entraObjectId, organisationId))
    expect(response.statusCode).toBe(201)
    return bodyOf(response).data
  }

  function list(query = '', options = {}) {
    return send({
      method: 'GET',
      url: `${LIST_ADDRESS}${query}`,
      userRoles: [roles.dataSteward],
      ...options
    })
  }

  function read(id, query = '', options = {}) {
    return send({
      method: 'GET',
      url: `${addressOf(id)}${query}`,
      userRoles: [roles.dataSteward],
      ...options
    })
  }

  function search(searchText, options = {}) {
    const { query = '', type, ...rest } = options
    return send({
      method: 'POST',
      url: `${SEARCH_ADDRESS}${query}`,
      userRoles: [roles.dataSteward],
      payload: peopleSearch(searchText, type),
      ...rest
    })
  }

  function storedPeople() {
    return server.db.collection(collectionNames.people).find({}).toArray()
  }

  function loggedText() {
    return JSON.stringify(logs)
  }

  describe('S03: Register a Person', () => {
    test('Register a Person: stores only their Entra Object ID and organisation, and shows their name from Entra ID', async () => {
      const response = await register(newPerson(ownerId, organisation.id))

      expect(response.statusCode).toBe(201)
      await expectResponseToMatchOpenApi(response, REGISTER)
      const { data } = bodyOf(response)
      expect(data).toEqual({
        type: 'people',
        id: expect.any(String),
        attributes: {
          entraObjectId: ownerId,
          name: OWNER_NAME,
          emailAddressReference: OWNER_EMAIL
        },
        relationships: {
          organisation: { data: { type: 'organisations', id: organisation.id } }
        },
        links: { self: addressOf(data.id) },
        meta: {
          systemCreatedDateTime: expect.stringMatching(ISO_DATE_TIME),
          systemUpdatedDateTime: expect.stringMatching(ISO_DATE_TIME),
          systemRevisionNumber: 1,
          directoryStatus: 'found'
        }
      })
      expect(response.headers.location).toBe(addressOf(data.id))
      expect(response.headers['cache-control']).toBe('no-store')

      const [stored] = await storedPeople()
      expect(Object.keys(stored).sort()).toEqual(
        [
          '_id',
          'entraObjectId',
          'organisationId',
          'systemCreatedByUserId',
          'systemCreatedDateTime',
          'systemRevisionNumber',
          'systemUpdatedByUserId',
          'systemUpdatedDateTime'
        ].sort()
      )
      expect(stored).toMatchObject({
        _id: idFromText(data.id),
        entraObjectId: ownerId,
        organisationId: idFromText(organisation.id),
        systemCreatedByUserId: testUser.oid
      })
      expect(JSON.stringify(stored)).not.toContain(OWNER_NAME)
      expect(JSON.stringify(stored)).not.toContain(OWNER_EMAIL)
    })

    test('checks the person in Entra ID with the administrator’s own delegated token', async () => {
      const administrator = { oid: randomUUID() }

      const response = await register(newPerson(ownerId, organisation.id), {
        user: administrator
      })

      expect(response.statusCode).toBe(201)
      expect(stub.exchanges).toEqual([
        expect.objectContaining({
          assertion: expect.any(String),
          client_assertion: expect.stringMatching(/^e30\./),
          scope: 'https://graph.microsoft.com/User.ReadBasic.All',
          requested_token_use: 'on_behalf_of'
        })
      ])
      expect(stub.graphCalls).toEqual([
        expect.objectContaining({
          url: `${GRAPH_BASE_URL}/users/${ownerId}?$select=id%2CdisplayName%2Cmail`
        })
      ])
      expect(stub.graphCallers()).toEqual([administrator.oid])
    })

    test('logs one line with the new person’s ID, and records who received their details, never the details', async () => {
      const { id } = await registered(ownerId)

      expect(logs).toContainEqual({
        level: 'info',
        args: [
          expect.objectContaining({
            event: expect.objectContaining({ action: 'person-registered' }),
            person: { id }
          }),
          'Person registered'
        ]
      })
      expect(auditEvents()).toEqual([
        expect.objectContaining({
          event: expect.objectContaining({
            type: ['change'],
            action: 'person-registered'
          }),
          user: { id: testUser.oid, roles: ['CATALOGUE_ADMINISTRATOR'] },
          person: { id }
        }),
        expect.objectContaining({
          event: expect.objectContaining({
            type: ['access'],
            action: 'person-registered'
          }),
          user: { id: testUser.oid },
          people: { ids: [id] }
        })
      ])
      expect(loggedText()).not.toContain(OWNER_NAME)
      expect(loggedText()).not.toContain(OWNER_EMAIL)
      expect(loggedText()).not.toContain(ownerId)
      expect(JSON.stringify(auditEvents())).not.toContain(OWNER_NAME)
      expect(JSON.stringify(auditEvents())).not.toContain(OWNER_EMAIL)
    })

    test('registers someone Entra ID has no email address for', async () => {
      const id = randomUUID()
      stub.addUser(id, 'Example Contractor')

      const response = await register(newPerson(id, organisation.id))

      expect(response.statusCode).toBe(201)
      await expectResponseToMatchOpenApi(response, REGISTER)
      expect(bodyOf(response).data.attributes).toEqual({
        entraObjectId: id,
        name: 'Example Contractor',
        emailAddressReference: null
      })
    })

    test.each([
      [
        'Entra Object ID',
        () => ({ ...newPerson(ownerId, organisation.id), attributes: {} }),
        [{ code: 'REQUIRED', pointer: ENTRA_OBJECT_ID_POINTER }]
      ],
      [
        'Organisation Name',
        () => ({ ...newPerson(ownerId, organisation.id), relationships: {} }),
        [{ code: 'REQUIRED', pointer: ORGANISATION_POINTER }]
      ],
      [
        'Entra Object ID and Organisation Name',
        () => ({ type: 'people', attributes: {} }),
        [
          { code: 'REQUIRED', pointer: ENTRA_OBJECT_ID_POINTER },
          { code: 'REQUIRED', pointer: '/data/relationships' }
        ]
      ]
    ])(
      'Reject a Person missing a mandatory attribute: %s',
      async (_attribute, data, expected) => {
        const response = await register(data())

        expect(response.statusCode).toBe(400)
        await expectResponseToMatchOpenApi(response, REGISTER)
        expect(
          errorsOf(response).map(({ code, source }) => ({
            code,
            pointer: source.pointer
          }))
        ).toEqual(expected)
        expect(stub.graphCalls).toEqual([])
        expect(await storedPeople()).toEqual([])
      }
    )

    test('Reject a Person missing a mandatory attribute: a blank Entra Object ID', async () => {
      const response = await register(newPerson('   ', organisation.id))

      expect(response.statusCode).toBe(400)
      expect(errorsOf(response)).toEqual([
        expect.objectContaining({
          code: 'REQUIRED',
          source: { pointer: ENTRA_OBJECT_ID_POINTER }
        })
      ])
    })

    test.each([
      ['in capitals', () => ownerId.toUpperCase()],
      ['with braces', () => `{${ownerId}}`],
      ['that is not a GUID', () => 'example.owner@example.gov.uk'],
      ['that is a number', () => 42]
    ])(
      'refuses an Entra Object ID %s with 400 INVALID_FORMAT, without calling Entra ID',
      async (_scenario, entraObjectId) => {
        const response = await register(
          newPerson(entraObjectId(), organisation.id)
        )

        expect(response.statusCode).toBe(400)
        await expectResponseToMatchOpenApi(response, REGISTER)
        expect(errorsOf(response)).toEqual([
          expect.objectContaining({
            code: 'INVALID_FORMAT',
            source: { pointer: ENTRA_OBJECT_ID_POINTER }
          })
        ])
        expect(stub.graphCalls).toEqual([])
      }
    )

    test('A Person can only be registered once: 409 PERSON_ALREADY_REGISTERED, without calling Entra ID again', async () => {
      await registered(ownerId)
      stub.graphCalls.length = 0

      const response = await register(newPerson(ownerId, otherOrganisation.id))

      expect(response.statusCode).toBe(409)
      await expectResponseToMatchOpenApi(response, REGISTER)
      expect(errorsOf(response)).toEqual([
        {
          status: '409',
          code: 'PERSON_ALREADY_REGISTERED',
          title: 'Person already registered',
          detail: 'That Person is already registered',
          source: { pointer: ENTRA_OBJECT_ID_POINTER }
        }
      ])
      expect(stub.graphCalls).toEqual([])
      expect(await storedPeople()).toHaveLength(1)
    })

    test('A Person can only be registered once, even when 2 registrations happen at the same moment', async () => {
      const responses = await Promise.all([
        register(newPerson(ownerId, organisation.id)),
        register(newPerson(ownerId, organisation.id))
      ])

      expect(responses.map(({ statusCode }) => statusCode).sort()).toEqual([
        201, 409
      ])
      const refused = responses.find(({ statusCode }) => statusCode === 409)
      await expectResponseToMatchOpenApi(refused, REGISTER)
      expect(codesOf(refused)).toEqual(['PERSON_ALREADY_REGISTERED'])
      expect(await storedPeople()).toHaveLength(1)
    })

    test('People with the same name are told apart by Entra Object ID, organisation and email address', async () => {
      const twinId = randomUUID()
      stub.addUser(twinId, OWNER_NAME, 'example.owner2@example.gov.uk')
      const first = await registered(ownerId, organisation.id)
      const second = await registered(twinId, otherOrganisation.id)

      const response = await list('?include=organisation')

      expect(response.statusCode).toBe(200)
      await expectResponseToMatchOpenApi(response, LIST)
      const people = bodyOf(response).data
      expect(people.map(({ id }) => id).sort()).toEqual(
        [first.id, second.id].sort()
      )
      expect(
        people.map(({ attributes, relationships }) => ({
          ...attributes,
          organisationId: relationships.organisation.data.id
        }))
      ).toEqual(
        expect.arrayContaining([
          {
            name: OWNER_NAME,
            emailAddressReference: OWNER_EMAIL,
            organisationId: organisation.id
          },
          {
            name: OWNER_NAME,
            emailAddressReference: 'example.owner2@example.gov.uk',
            organisationId: otherOrganisation.id
          }
        ])
      )
      expect(
        bodyOf(response)
          .included.map(({ attributes }) => attributes.name)
          .sort()
      ).toEqual(['Example Agency', 'Example Department'])
    })

    test.each([
      ['that does not exist', () => UNKNOWN_ID],
      ['whose ID is not a UUID', () => 'APHA'],
      ['whose ID is empty', () => '']
    ])(
      'Reject an unknown Organisation: one %s gets 404 UNKNOWN_ORGANISATION, without calling Entra ID',
      async (_scenario, organisationId) => {
        const response = await register(newPerson(ownerId, organisationId()))

        expect(response.statusCode).toBe(404)
        await expectResponseToMatchOpenApi(response, REGISTER)
        expect(errorsOf(response)).toEqual([
          {
            status: '404',
            code: 'UNKNOWN_ORGANISATION',
            title: 'Unknown organisation',
            detail: 'The Organisation does not exist',
            source: { pointer: ORGANISATION_POINTER }
          }
        ])
        expect(stub.graphCalls).toEqual([])
        expect(await storedPeople()).toEqual([])
      }
    )

    test('Reject a person Entra ID does not know: 422 PERSON_NOT_IN_DIRECTORY, and nothing is stored', async () => {
      const response = await register(newPerson(randomUUID(), organisation.id))

      expect(response.statusCode).toBe(422)
      await expectResponseToMatchOpenApi(response, REGISTER)
      expect(errorsOf(response)).toEqual([
        {
          status: '422',
          code: 'PERSON_NOT_IN_DIRECTORY',
          title: 'Person not in Entra ID',
          detail: 'The person was not found in Entra ID',
          source: { pointer: ENTRA_OBJECT_ID_POINTER }
        }
      ])
      expect(await storedPeople()).toEqual([])
      expect(auditEvents()).toEqual([])
    })

    test.each([
      ['Graph answers 503', () => ({ status: 503, body: '' })],
      ['Graph refuses the token', () => ({ status: 403, body: '' })],
      ['Graph takes too long', never],
      [
        'Graph cannot be reached',
        () => Promise.reject(new TypeError('fetch failed'))
      ]
    ])(
      'fails closed with 503 DIRECTORY_UNAVAILABLE when %s, and stores nothing',
      async (_scenario, answer) => {
        stub.graph = answer

        const response = await register(newPerson(ownerId, organisation.id))

        expect(response.statusCode).toBe(503)
        await expectResponseToMatchOpenApi(response, REGISTER)
        expect(errorsOf(response)).toEqual([
          {
            status: '503',
            code: 'DIRECTORY_UNAVAILABLE',
            title: 'Directory unavailable',
            detail: 'Microsoft Entra ID could not be reached. Try again later'
          }
        ])
        expect(await storedPeople()).toEqual([])
        expect(logs).toContainEqual({
          level: 'error',
          args: [
            expect.objectContaining({
              event: expect.objectContaining({
                action: 'microsoft-graph-request',
                reason: expect.stringMatching(/^ERR_GRAPH_/)
              })
            }),
            'Microsoft Entra ID could not be used'
          ]
        })
        expect(loggedText()).not.toContain(ownerId)
        expect(loggedText()).not.toContain(GRAPH_BASE_URL)
      }
    )

    test('fails closed with 503 DIRECTORY_UNAVAILABLE when the token exchange times out, without calling Graph', async () => {
      stub.tokenEndpoint = never

      const response = await register(newPerson(ownerId, organisation.id), {
        user: { oid: randomUUID() }
      })

      expect(response.statusCode).toBe(503)
      await expectResponseToMatchOpenApi(response, REGISTER)
      expect(codesOf(response)).toEqual(['DIRECTORY_UNAVAILABLE'])
      expect(stub.graphCalls).toEqual([])
      expect(logs).toContainEqual({
        level: 'error',
        args: [
          expect.objectContaining({
            event: expect.objectContaining({
              reason: 'ERR_TOKEN_EXCHANGE_TIMEOUT'
            })
          }),
          'Microsoft Entra ID could not be used'
        ]
      })
    })

    test('fails closed with 503 when Entra ID refuses the token exchange, logging only its error code', async () => {
      stub.tokenEndpoint = () => ({
        status: 400,
        body: JSON.stringify({
          error: 'invalid_grant',
          error_description: 'AADSTS50013: Example Owner is not allowed'
        })
      })

      const response = await register(newPerson(ownerId, organisation.id), {
        user: { oid: randomUUID() }
      })

      expect(response.statusCode).toBe(503)
      expect(logs).toContainEqual({
        level: 'error',
        args: [
          expect.objectContaining({
            event: expect.objectContaining({
              reason: 'ERR_TOKEN_EXCHANGE_REFUSED'
            }),
            http: { response: { status_code: 400 } },
            error: { code: 'invalid_grant' }
          }),
          'Microsoft Entra ID could not be used'
        ]
      })
      expect(loggedText()).not.toContain('AADSTS')
      expect(loggedText()).not.toContain(OWNER_NAME)
    })

    test('refuses a client-generated ID with 403 READ_ONLY', async () => {
      const response = await register({
        ...newPerson(ownerId, organisation.id),
        id: randomUUID()
      })

      expect(response.statusCode).toBe(403)
      await expectResponseToMatchOpenApi(response, REGISTER)
      expect(codesOf(response)).toEqual(['READ_ONLY'])
    })

    test('refuses a body for another type with 409 ID_MISMATCH', async () => {
      const response = await register({
        ...newPerson(ownerId, organisation.id),
        type: 'organisations'
      })

      expect(response.statusCode).toBe(409)
      await expectResponseToMatchOpenApi(response, REGISTER)
      expect(codesOf(response)).toEqual(['ID_MISMATCH'])
    })

    test('refuses a name or email address sent with the person, which is never stored, with 400 UNKNOWN_MEMBER', async () => {
      const data = newPerson(ownerId, organisation.id)
      data.attributes.name = OWNER_NAME

      const response = await register(data)

      expect(response.statusCode).toBe(400)
      await expectResponseToMatchOpenApi(response, REGISTER)
      expect(codesOf(response)).toEqual(['UNKNOWN_MEMBER'])
    })
  })

  describe('listing people', () => {
    test('lists registered people by Entra Object ID, with their names and email addresses from Entra ID, for a data steward', async () => {
      const owner = await registered(ownerId)
      const steward = await registered(stewardId, otherOrganisation.id)
      audit.mockClear()

      const response = await list()

      expect(response.statusCode).toBe(200)
      await expectResponseToMatchOpenApi(response, LIST)
      const body = bodyOf(response)
      const expectedOrder = [
        [ownerId, owner],
        [stewardId, steward]
      ].sort(([a], [b]) => a.localeCompare(b))
      expect(body.data.map(({ id }) => id)).toEqual(
        expectedOrder.map(([, person]) => person.id)
      )
      // Data stewards don't see the Entra Object ID
      expect(body.data.find(({ id }) => id === owner.id).attributes).toEqual({
        name: OWNER_NAME,
        emailAddressReference: OWNER_EMAIL
      })
      expect(body.included).toBeUndefined()
      expect(body.meta).toEqual({
        total: 2,
        page: { number: 1, size: 10, totalPages: 1 }
      })
      expect(body.links.self).toBe(
        '/v1/people?page%5Bnumber%5D=1&page%5Bsize%5D=10'
      )
      expect(auditEvents()).toEqual([
        expect.objectContaining({
          event: expect.objectContaining({ action: 'people-listed' }),
          user: { id: testUser.oid },
          people: { ids: expectedOrder.map(([, person]) => person.id) }
        })
      ])
    })

    test('gives catalogue administrators each person’s Entra Object ID too', async () => {
      await registered(ownerId)

      const response = await list('', { userRoles: [roles.administrator] })

      expect(response.statusCode).toBe(200)
      await expectResponseToMatchOpenApi(response, LIST)
      expect(bodyOf(response).data[0].attributes).toEqual({
        entraObjectId: ownerId,
        name: OWNER_NAME,
        emailAddressReference: OWNER_EMAIL
      })
    })

    test('includes each person’s organisation once when asked, and keeps include in the page links', async () => {
      await registered(ownerId)
      await registered(stewardId)

      const response = await list('?include=organisation&page[size]=1')

      expect(response.statusCode).toBe(200)
      await expectResponseToMatchOpenApi(response, LIST)
      const body = bodyOf(response)
      expect(body.included).toEqual([
        expect.objectContaining({ type: 'organisations', id: organisation.id })
      ])
      expect(body.links.next).toBe(
        '/v1/people?include=organisation&page%5Bnumber%5D=2&page%5Bsize%5D=1'
      )
    })

    test('keeps the names it read when registering, so listing them again needs no Graph call', async () => {
      await registered(ownerId)
      await registered(stewardId)
      stub.graphCalls.length = 0

      await list()
      await list()

      // Registering kept both names, so the lists didn't need Graph
      expect(stub.graphCalls).toEqual([])
    })

    test('shows a person who has left with directoryStatus notFound and no name', async () => {
      const { id } = await registered(ownerId)
      // They leave Defra, and a new instance has no names in memory
      stub.users.delete(ownerId)
      const fresh = await startServer({
        MONGO_DATABASE: server.db.databaseName
      })

      try {
        const response = await sender(fresh.server)({
          method: 'GET',
          url: addressOf(id),
          userRoles: [roles.dataSteward]
        })

        expect(response.statusCode).toBe(200)
        await expectResponseToMatchOpenApi(response, READ)
        expect(bodyOf(response).data).toMatchObject({
          attributes: { name: null, emailAddressReference: null },
          meta: { directoryStatus: 'notFound' }
        })
      } finally {
        await fresh.server.stop({ timeout: 0 })
        globalThis.fetchMock.resetMocks()
        stub = await serveEntraAndGraph()
      }
    })

    test('still lists people when Graph is unavailable, with directoryStatus unavailable and no names, and records no one as provided', async () => {
      await registered(ownerId)
      await registered(stewardId)
      const fresh = await startServer({
        MONGO_DATABASE: server.db.databaseName
      })
      fresh.stub.graph = () => ({ status: 503, body: '' })
      audit.mockClear()

      try {
        const response = await sender(fresh.server)({
          method: 'GET',
          url: LIST_ADDRESS,
          userRoles: [roles.dataSteward]
        })

        expect(response.statusCode).toBe(200)
        await expectResponseToMatchOpenApi(response, LIST)
        expect(
          bodyOf(response).data.map(({ attributes, meta }) => ({
            ...attributes,
            ...meta
          }))
        ).toEqual([
          expect.objectContaining({
            name: null,
            emailAddressReference: null,
            directoryStatus: 'unavailable'
          }),
          expect.objectContaining({
            name: null,
            emailAddressReference: null,
            directoryStatus: 'unavailable'
          })
        ])
        expect(auditEvents()).toEqual([])
        expect(fresh.logs).toContainEqual({
          level: 'error',
          args: [
            expect.objectContaining({
              event: expect.objectContaining({ reason: 'ERR_GRAPH_REFUSED' }),
              http: { response: { status_code: 503 } }
            }),
            'Microsoft Entra ID could not be used'
          ]
        })
      } finally {
        await fresh.server.stop({ timeout: 0 })
        globalThis.fetchMock.resetMocks()
        stub = await serveEntraAndGraph()
      }
    })

    test('records no one as provided when the response fails before it is complete', async () => {
      await registered(ownerId)
      audit.mockClear()
      const collection = server.db.collection(collectionNames.organisations)
      const prototype = collection.constructor.prototype
      const find = prototype.find
      vi.spyOn(prototype, 'find').mockImplementation(function (...args) {
        if (this.collectionName === collectionNames.organisations) {
          throw new Error('The database is unavailable')
        }
        return find.apply(this, args)
      })

      const response = await list('?include=organisation')

      expect(response.statusCode).toBe(500)
      await expectResponseToMatchOpenApi(response, LIST)
      expect(auditEvents()).toEqual([])
    })

    test('gives an empty list when no one is registered, without calling Graph', async () => {
      const response = await list()

      expect(response.statusCode).toBe(200)
      await expectResponseToMatchOpenApi(response, LIST)
      expect(bodyOf(response).data).toEqual([])
      expect(stub.graphCalls).toEqual([])
      expect(auditEvents()).toEqual([])
    })

    test.each([
      ['an include it does not have', '?include=person'],
      ['a filter', '?filter[search]=Example'],
      ['a page size over 100', '?page[size]=101']
    ])(
      'refuses %s with 400 INVALID_QUERY_PARAMETER',
      async (_scenario, query) => {
        const response = await list(query)

        expect(response.statusCode).toBe(400)
        await expectResponseToMatchOpenApi(response, LIST)
        expect(codesOf(response)).toEqual(['INVALID_QUERY_PARAMETER'])
      }
    )
  })

  describe('reading a person', () => {
    test('reads one registered person, with their organisation when asked', async () => {
      const { id } = await registered(ownerId)
      audit.mockClear()

      const response = await read(id, '?include=organisation')

      expect(response.statusCode).toBe(200)
      await expectResponseToMatchOpenApi(response, READ)
      const body = bodyOf(response)
      expect(body.data).toMatchObject({
        id,
        attributes: { name: OWNER_NAME, emailAddressReference: OWNER_EMAIL },
        meta: { directoryStatus: 'found' }
      })
      expect(body.data.attributes.entraObjectId).toBeUndefined()
      expect(body.included).toEqual([
        expect.objectContaining({ id: organisation.id })
      ])
      expect(auditEvents()).toEqual([
        expect.objectContaining({
          event: expect.objectContaining({ action: 'person-read' }),
          people: { ids: [id] }
        })
      ])
    })

    test.each([
      ['an unknown ID', UNKNOWN_ID],
      ['an ID that is not a UUID', 'APHA']
    ])('answers %s with 404 NOT_FOUND', async (_scenario, id) => {
      const response = await read(id)

      expect(response.statusCode).toBe(404)
      await expectResponseToMatchOpenApi(response, READ)
      expect(codesOf(response)).toEqual(['NOT_FOUND'])
    })
  })

  describe('searching for registered people by name', () => {
    test('finds registered people whose name matches, by POST, and only them', async () => {
      const owner = await registered(ownerId)
      await registered(stewardId)
      // In Entra ID with a matching name, but not registered
      stub.addUser(randomUUID(), 'Example Ownerless', 'x@example.gov.uk')
      audit.mockClear()
      stub.graphCalls.length = 0

      const response = await search('example own')

      expect(response.statusCode).toBe(200)
      await expectResponseToMatchOpenApi(response, SEARCH)
      expect(bodyOf(response)).toEqual({
        data: [
          expect.objectContaining({
            id: owner.id,
            attributes: { name: OWNER_NAME, emailAddressReference: OWNER_EMAIL }
          })
        ],
        meta: { total: 1, page: { number: 1, size: 10, totalPages: 1 } }
      })
      const [graphCall] = stub.graphCalls
      expect(new URL(graphCall.url).searchParams.get('$search')).toBe(
        '"displayName:example" AND "displayName:own"'
      )
      expect(graphCall.consistencyLevel).toBe('eventual')
      expect(auditEvents()).toEqual([
        expect.objectContaining({
          event: expect.objectContaining({ action: 'people-searched' }),
          people: { ids: [owner.id] }
        })
      ])
      expect(loggedText()).not.toContain('example own')
    })

    test('gives pages of matches, with organisations when asked', async () => {
      await registered(ownerId)
      await registered(stewardId, otherOrganisation.id)

      const response = await search('Example', {
        query: '?page[size]=1&page[number]=2&include=organisation',
        userRoles: [roles.administrator]
      })

      expect(response.statusCode).toBe(200)
      await expectResponseToMatchOpenApi(response, SEARCH)
      const body = bodyOf(response)
      expect(body.data).toHaveLength(1)
      expect(body.data[0].attributes.entraObjectId).toBe(
        [ownerId, stewardId].sort()[1]
      )
      expect(body.included).toHaveLength(1)
      expect(body.meta).toEqual({
        total: 2,
        page: { number: 2, size: 1, totalPages: 2 }
      })
    })

    test('finds no one when no registered person matches, and records no one as provided', async () => {
      await registered(ownerId)
      audit.mockClear()

      const response = await search('Nobody')

      expect(response.statusCode).toBe(200)
      await expectResponseToMatchOpenApi(response, SEARCH)
      expect(bodyOf(response).data).toEqual([])
      expect(auditEvents()).toEqual([])
    })

    test.each([
      [
        'one character',
        'J',
        'SEARCH_TERMS_TOO_SHORT',
        'Enter at least 2 characters'
      ],
      [
        'only spaces',
        '   ',
        'SEARCH_TERMS_TOO_SHORT',
        'Enter at least 2 characters'
      ],
      ['nothing', '', 'SEARCH_TERMS_TOO_SHORT', 'Enter at least 2 characters'],
      [
        'more than 100 characters',
        'e'.repeat(101),
        'SEARCH_TERMS_TOO_LONG',
        'Search terms must be 100 characters or fewer'
      ],
      [
        'more than 200 characters as sent',
        `Jo${' '.repeat(199)}`,
        'SEARCH_TERMS_TOO_LONG',
        'Search terms must be 100 characters or fewer'
      ],
      [
        'characters a name never has',
        'Example" OR "displayName:a',
        'INVALID_FORMAT',
        'The value is not in the right format'
      ]
    ])(
      'refuses search text with %s, without calling Entra ID',
      async (_scenario, searchText, code, detail) => {
        const response = await search(searchText)

        expect(response.statusCode).toBe(400)
        await expectResponseToMatchOpenApi(response, SEARCH)
        expect(errorsOf(response)).toEqual([
          expect.objectContaining({
            code,
            detail,
            source: { pointer: '/data/attributes/searchText' }
          })
        ])
        expect(stub.graphCalls).toEqual([])
        expect(stub.exchanges).toEqual([])
      }
    )

    test('refuses a search with no search text with 400 REQUIRED', async () => {
      const response = await send({
        method: 'POST',
        url: SEARCH_ADDRESS,
        userRoles: [roles.dataSteward],
        payload: { data: { type: 'peopleSearches', attributes: {} } }
      })

      expect(response.statusCode).toBe(400)
      await expectResponseToMatchOpenApi(response, SEARCH)
      expect(codesOf(response)).toEqual(['REQUIRED'])
    })

    test('refuses a search with an id with 400 UNKNOWN_MEMBER', async () => {
      const response = await send({
        method: 'POST',
        url: SEARCH_ADDRESS,
        userRoles: [roles.dataSteward],
        payload: { data: { ...peopleSearch('Example').data, id: 'x' } }
      })

      expect(response.statusCode).toBe(400)
      await expectResponseToMatchOpenApi(response, SEARCH)
      expect(codesOf(response)).toEqual(['UNKNOWN_MEMBER'])
    })

    test('refuses a search of another type with 409 ID_MISMATCH', async () => {
      const response = await search('Example', {
        type: 'directoryUserSearches'
      })

      expect(response.statusCode).toBe(409)
      await expectResponseToMatchOpenApi(response, SEARCH)
      expect(codesOf(response)).toEqual(['ID_MISMATCH'])
    })

    test('fails with 503 DIRECTORY_UNAVAILABLE when Graph is unavailable, rather than finding no one', async () => {
      await registered(ownerId)
      stub.graph = () => ({ status: 503, body: '' })

      const response = await search('Example')

      expect(response.statusCode).toBe(503)
      await expectResponseToMatchOpenApi(response, SEARCH)
      expect(codesOf(response)).toEqual(['DIRECTORY_UNAVAILABLE'])
    })

    test('refuses a next-page link to another host, never sending the Graph token there', async () => {
      await registered(ownerId)
      stub.graph = () => ({
        status: 200,
        body: JSON.stringify({
          value: [{ id: ownerId, displayName: OWNER_NAME, mail: OWNER_EMAIL }],
          '@odata.nextLink':
            'https://graph.example.com/v1.0/users?$skiptoken=next'
        })
      })

      const response = await search('Example')

      expect(response.statusCode).toBe(503)
      await expectResponseToMatchOpenApi(response, SEARCH)
      expect(
        globalThis.fetchMock
          .requests()
          .filter(({ url }) => url.startsWith('https://graph.example.com'))
      ).toEqual([])
      expect(logs).toContainEqual({
        level: 'error',
        args: [
          expect.objectContaining({
            event: expect.objectContaining({
              reason: 'ERR_GRAPH_ADDRESS_REFUSED'
            })
          }),
          'Microsoft Entra ID could not be used'
        ]
      })
      expect(loggedText()).not.toContain('graph.example.com')
    })

    test('follows next-page links on Graph, and warns when there are more matches than it reads', async () => {
      await registered(ownerId)
      stub.graphCalls.length = 0
      let page = 0
      stub.graph = (request) => {
        page += 1
        const nextLink = `${GRAPH_BASE_URL}/users?$skiptoken=${page}`
        return {
          status: 200,
          body: JSON.stringify({
            value:
              page === 1
                ? [{ id: ownerId, displayName: OWNER_NAME, mail: OWNER_EMAIL }]
                : [],
            '@odata.nextLink': nextLink,
            requested: request.url
          })
        }
      }

      const response = await search('Example')

      expect(response.statusCode).toBe(200)
      expect(bodyOf(response).meta.total).toBe(1)
      expect(stub.graphCalls).toHaveLength(5)
      expect(stub.graphCalls[1].url).toBe(
        `${GRAPH_BASE_URL}/users?$skiptoken=1`
      )
      expect(logs).toContainEqual({
        level: 'warn',
        args: [
          { event: { reason: 'PEOPLE_SEARCH_INCOMPLETE' } },
          'People search read only the first matches in Microsoft Entra ID'
        ]
      })
    })
  })

  describe('each user’s own Graph token', () => {
    test("uses each user's own Graph token, never another user's", async () => {
      await registered(ownerId)
      const fresh = await startServer({
        MONGO_DATABASE: server.db.databaseName
      })

      try {
        const sendTo = sender(fresh.server)
        for (const user of [testUser, otherUser, testUser]) {
          const response = await sendTo({
            method: 'POST',
            url: SEARCH_ADDRESS,
            user,
            userRoles: [roles.dataSteward],
            payload: peopleSearch('Example')
          })
          expect(response.statusCode).toBe(200)
        }

        expect(fresh.stub.graphCallers()).toEqual([
          testUser.oid,
          otherUser.oid,
          testUser.oid
        ])
        // One exchange for each user: the first user's token was kept for
        // them
        expect(fresh.stub.exchanges).toHaveLength(2)
      } finally {
        await fresh.server.stop({ timeout: 0 })
        globalThis.fetchMock.resetMocks()
        stub = await serveEntraAndGraph()
      }
    })
  })

  describe('authorisation', () => {
    const peopleRoutes = [
      ['list people', () => ({ method: 'GET', url: LIST_ADDRESS }), LIST],
      [
        'search for people',
        () => ({
          method: 'POST',
          url: SEARCH_ADDRESS,
          payload: peopleSearch('Example')
        }),
        SEARCH
      ],
      [
        'read a person',
        () => ({ method: 'GET', url: addressOf(UNKNOWN_ID) }),
        READ
      ],
      [
        'register a person',
        () => ({
          method: 'POST',
          url: LIST_ADDRESS,
          payload: { data: newPerson(ownerId, organisation.id) }
        }),
        REGISTER
      ]
    ]

    test.each(peopleRoutes)(
      'refuses a catalogue user, who never needs people’s details, the right to %s',
      async (_action, request, operation) => {
        const response = await send({
          ...request(),
          userRoles: [roles.catalogueUser]
        })

        expect(response.statusCode).toBe(403)
        await expectResponseToMatchOpenApi(response, operation)
        expect(codesOf(response)).toEqual(['FORBIDDEN'])
        expect(stub.graphCalls).toEqual([])
      }
    )

    test.each([
      ['no catalogue role', []],
      ['only the DataOwner role', [roles.dataOwner]]
    ])(
      'refuses a user with %s on every people route',
      async (_scenario, userRoles) => {
        for (const [, request, operation] of peopleRoutes) {
          const response = await send({ ...request(), userRoles })

          expect(response.statusCode).toBe(403)
          await expectResponseToMatchOpenApi(response, operation)
        }
        expect(stub.graphCalls).toEqual([])
      }
    )

    test('refuses a request with no token on every people route', async () => {
      for (const [, request, operation] of peopleRoutes) {
        const response = await send({ ...request(), userRoles: null })

        expect(response.statusCode).toBe(401)
        await expectResponseToMatchOpenApi(response, operation)
      }
    })

    test('refuses a data steward the right to register a person', async () => {
      const response = await register(newPerson(ownerId, organisation.id), {
        userRoles: [roles.dataSteward]
      })

      expect(response.statusCode).toBe(403)
      await expectResponseToMatchOpenApi(response, REGISTER)
      expect(codesOf(response)).toEqual(['FORBIDDEN'])
      expect(stub.graphCalls).toEqual([])
    })

    test.each([
      ['a data steward', [roles.dataSteward]],
      ['a catalogue administrator', [roles.administrator]],
      [
        'a data steward who is also an administrator',
        [roles.dataSteward, roles.administrator]
      ]
    ])(
      'lets %s list, search for and read people',
      async (_scenario, userRoles) => {
        const { id } = await registered(ownerId)

        for (const request of [
          { method: 'GET', url: LIST_ADDRESS },
          {
            method: 'POST',
            url: SEARCH_ADDRESS,
            payload: peopleSearch('Example')
          },
          { method: 'GET', url: addressOf(id) }
        ]) {
          const response = await send({ ...request, userRoles })
          expect(response.statusCode, request.url).toBe(200)
        }
      }
    )
  })
})

describe('#people when Microsoft Graph throttles the service', () => {
  let server
  let stub
  let send

  beforeAll(async () => {
    ;({ server, stub } = await startServer())
    send = sender(server)
  })

  afterAll(async () => {
    await stopServer(server)
  })

  test('answers 503 and stops calling Graph until its Retry-After has passed', async () => {
    stub.graph = () => ({
      status: 429,
      headers: { 'retry-after': '120' },
      body: ''
    })

    const first = await send({
      method: 'POST',
      url: SEARCH_ADDRESS,
      payload: peopleSearch('Example')
    })
    const second = await send({
      method: 'POST',
      url: '/v1/directory-users/searches',
      payload: peopleSearch('Example', 'directoryUserSearches')
    })

    expect(first.statusCode).toBe(503)
    await expectResponseToMatchOpenApi(first, SEARCH)
    expect(codesOf(first)).toEqual(['DIRECTORY_UNAVAILABLE'])
    expect(second.statusCode).toBe(503)
    expect(stub.graphCalls).toHaveLength(1)
  })
})

describe('#people rate limit', () => {
  let server
  let send

  beforeAll(async () => {
    ;({ server } = await startServer({ RATE_LIMIT_SEARCHES_PER_MINUTE: '1' }))
    send = sender(server)
  })

  afterAll(async () => {
    await stopServer(server)
  })

  test('limits how often each user reads people’s names, with 429 TOO_MANY_REQUESTS and Retry-After', async () => {
    const request = {
      method: 'GET',
      url: LIST_ADDRESS,
      userRoles: [roles.dataSteward]
    }

    const first = await send(request)
    const second = await send(request)

    expect(first.statusCode).toBe(200)
    expect(second.statusCode).toBe(429)
    await expectResponseToMatchOpenApi(second, LIST)
    expect(codesOf(second)).toEqual(['TOO_MANY_REQUESTS'])
    expect(Number(second.headers['retry-after'])).toBeGreaterThan(0)
  })
})
