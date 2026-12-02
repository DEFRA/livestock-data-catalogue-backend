import { randomUUID } from 'node:crypto'

import { ReadPreference } from 'mongodb'

import { roles } from '#/common/constants/roles.js'
import { collectionNames } from '#/database/collection-names.js'
import { idFromText } from '#/repositories/ids.js'
import {
  bearerHeaders,
  entraEnv,
  serveSigningKeys,
  testUser
} from '#test/helpers/access-tokens.js'
import { validDocument } from '#test/helpers/catalogue-documents.js'
import {
  expectErrorToMatchOpenApi,
  expectResponseToMatchOpenApi
} from '#test/helpers/openapi.js'

const JSON_API = 'application/vnd.api+json'
const NO_STORE = 'no-store'
// High enough that this file's changes never reach the rate limit, which
// has its own test below
const CHANGES_PER_MINUTE_FOR_TESTS = '10000'
const ISO_DATE_TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/
const UUID_TEXT =
  /^[\da-f]{8}-[\da-f]{4}-4[\da-f]{3}-[89ab][\da-f]{3}-[\da-f]{12}$/

const LIST_ADDRESS = '/v1/delivery-groups'
const ORGANISATIONS_ADDRESS = '/v1/organisations'
const UNKNOWN_ID = '00000000-0000-4000-8000-0000000000ff'

const NAME_POINTER = '/data/attributes/name'
const DESCRIPTION_POINTER = '/data/attributes/description'
const ORGANISATION_POINTER = '/data/relationships/organisation'

const LIST = { method: 'GET', path: LIST_ADDRESS }
const CREATE = { method: 'POST', path: LIST_ADDRESS }
const READ = { method: 'GET', path: '/v1/delivery-groups/{deliveryGroupId}' }
const CHANGE = {
  method: 'PATCH',
  path: '/v1/delivery-groups/{deliveryGroupId}'
}

// Users who can't create or change delivery groups, though they can read
// them
const NOT_ADMINISTRATORS = [
  ['a catalogue user', [roles.catalogueUser]],
  ['a data steward', [roles.dataSteward]]
]
// Users with no catalogue role, who can do nothing
const NO_CATALOGUE_ROLE = [
  ['no catalogue role', []],
  ['only the DataOwner role', [roles.dataOwner]]
]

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

function organisationLinkage(id) {
  return { data: { type: 'organisations', id } }
}

// A new delivery group's `data`, in an organisation
function newDeliveryGroup(attributes, organisationId) {
  return {
    type: 'deliveryGroups',
    attributes,
    relationships: { organisation: organisationLinkage(organisationId) }
  }
}

async function startServer(environment) {
  vi.resetModules()
  for (const [name, value] of Object.entries({
    ...entraEnv,
    MONGO_DATABASE: `test-${randomUUID()}`,
    ...environment
  })) {
    vi.stubEnv(name, value)
  }
  await serveSigningKeys()
  const { createServer } = await import('#/server.js')
  const server = await createServer()
  await server.initialize()
  return server
}

async function stopServer(server) {
  await server.db.dropDatabase()
  await server.stop({ timeout: 0 })
  vi.unstubAllEnvs()
  globalThis.fetchMock.resetMocks()
}

describe('#delivery groups', () => {
  let server
  // The organisation most tests create delivery groups in
  let organisation

  beforeAll(async () => {
    server = await startServer({
      RATE_LIMIT_CHANGES_PER_MINUTE: CHANGES_PER_MINUTE_FOR_TESTS
    })
  })

  beforeEach(async () => {
    organisation = await createOrganisation('Example Digital Services')
  })

  afterEach(async () => {
    vi.restoreAllMocks()
    await Promise.all(
      [
        collectionNames.deliveryGroups,
        collectionNames.organisations,
        collectionNames.dataAssets
      ].map((name) => server.db.collection(name).deleteMany({}))
    )
  })

  afterAll(async () => {
    await stopServer(server)
  })

  async function send({
    method,
    url,
    userRoles = [roles.administrator],
    payload,
    headers = {}
  }) {
    return server.inject({
      method,
      url,
      headers: {
        accept: JSON_API,
        ...(payload !== undefined && { 'content-type': JSON_API }),
        ...(userRoles && (await bearerHeaders(userRoles))),
        ...headers
      },
      ...(payload !== undefined && { payload: JSON.stringify(payload) })
    })
  }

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

  function create(data, options = {}) {
    return send({
      method: 'POST',
      url: LIST_ADDRESS,
      payload: { data },
      ...options
    })
  }

  function read(id, options = {}) {
    return send({
      method: 'GET',
      url: addressOf(id),
      userRoles: [roles.catalogueUser],
      ...options
    })
  }

  function list(query = '', options = {}) {
    return send({
      method: 'GET',
      url: `${LIST_ADDRESS}${query}`,
      userRoles: [roles.catalogueUser],
      ...options
    })
  }

  // A change to a delivery group, with the If-Match its last read gave,
  // unless the test sends its own headers
  function change(deliveryGroup, members, options = {}) {
    return send({
      method: 'PATCH',
      url: addressOf(deliveryGroup.id),
      payload: {
        data: { type: 'deliveryGroups', id: deliveryGroup.id, ...members }
      },
      headers: {
        'if-match': `"${deliveryGroup.meta.systemRevisionNumber}"`
      },
      ...options
    })
  }

  // Creates a delivery group, checking it was created, and gives the
  // resource
  async function createDeliveryGroup(
    name,
    { description, organisationId = organisation.id } = {}
  ) {
    const response = await create(
      newDeliveryGroup({ name, description }, organisationId)
    )
    expect(response.statusCode, name).toBe(201)
    await expectResponseToMatchOpenApi(response, CREATE)
    return bodyOf(response).data
  }

  async function currentOf(deliveryGroup) {
    return bodyOf(await read(deliveryGroup.id)).data
  }

  function storedDeliveryGroup(id) {
    return server.db
      .collection(collectionNames.deliveryGroups)
      .findOne({ _id: idFromText(id) })
  }

  async function total() {
    return bodyOf(await list()).meta.total
  }

  describe('S04 Create a Delivery Group within an Organisation', () => {
    test('Create a Delivery Group within DDTS: saved with its name and description, linked to its organisation, at its own address', async () => {
      const response = await create(
        newDeliveryGroup(
          {
            name: 'Example Delivery Group',
            description: 'A made-up delivery group'
          },
          organisation.id
        )
      )

      expect(response.statusCode).toBe(201)
      await expectResponseToMatchOpenApi(response, CREATE)
      const { data } = bodyOf(response)
      expect(data).toEqual({
        type: 'deliveryGroups',
        id: expect.stringMatching(UUID_TEXT),
        attributes: {
          name: 'Example Delivery Group',
          description: 'A made-up delivery group'
        },
        relationships: { organisation: organisationLinkage(organisation.id) },
        links: { self: addressOf(data.id) },
        meta: {
          systemCreatedDateTime: expect.stringMatching(ISO_DATE_TIME),
          systemUpdatedDateTime: data.meta.systemCreatedDateTime,
          systemRevisionNumber: 1
        }
      })
      expect(response.headers.location).toBe(addressOf(data.id))
      expect(response.headers.etag).toBe('"1"')
      expect(response.headers['cache-control']).toBe(NO_STORE)

      const readBack = await read(data.id)
      expect(bodyOf(readBack)).toEqual({ data })
    })

    test('saves typed text trimmed, keeping each line of the description, and leaves out a blank description', async () => {
      const withDescription = await create(
        newDeliveryGroup(
          {
            name: '  Example Delivery Group  ',
            description: '  A made-up group\r\nwith 2 lines  '
          },
          organisation.id
        )
      )
      const withBlankDescription = await create(
        newDeliveryGroup(
          { name: 'Other Delivery Group', description: '  ' },
          organisation.id
        )
      )

      expect(withDescription.statusCode).toBe(201)
      await expectResponseToMatchOpenApi(withDescription, CREATE)
      expect(bodyOf(withDescription).data.attributes).toEqual({
        name: 'Example Delivery Group',
        description: 'A made-up group\nwith 2 lines'
      })
      expect(withBlankDescription.statusCode).toBe(201)
      await expectResponseToMatchOpenApi(withBlankDescription, CREATE)
      expect(bodyOf(withBlankDescription).data.attributes).toEqual({
        name: 'Other Delivery Group'
      })
    })

    test('records who created it, and never returns it', async () => {
      const created = await createDeliveryGroup('Example Delivery Group')

      const stored = await storedDeliveryGroup(created.id)

      expect(stored.systemCreatedByUserId).toBe(testUser.oid)
      expect(stored.systemUpdatedByUserId).toBe(testUser.oid)
      expect(JSON.stringify(created)).not.toContain(testUser.oid)
    })

    test.each([
      ['no name', { attributes: {} }, NAME_POINTER],
      ['a blank name', { attributes: { name: '   ' } }, NAME_POINTER],
      ['no relationships', { relationships: undefined }, '/data/relationships'],
      ['no organisation', { relationships: {} }, ORGANISATION_POINTER],
      [
        'a null organisation',
        { relationships: { organisation: { data: null } } },
        `${ORGANISATION_POINTER}/data`
      ]
    ])(
      'Reject a Delivery Group missing a mandatory attribute: refuses %s with 400 REQUIRED',
      async (_description, members, pointer) => {
        const response = await create({
          ...newDeliveryGroup(
            { name: 'Example Delivery Group' },
            organisation.id
          ),
          ...members
        })

        expect(response.statusCode).toBe(400)
        await expectResponseToMatchOpenApi(response, CREATE)
        expect(errorsOf(response)).toEqual([
          expect.objectContaining({ code: 'REQUIRED', source: { pointer } })
        ])
        expect(await total()).toBe(0)
      }
    )

    test('reports a missing name and a missing organisation together', async () => {
      const response = await create({
        type: 'deliveryGroups',
        attributes: {},
        relationships: {}
      })

      expect(response.statusCode).toBe(400)
      await expectResponseToMatchOpenApi(response, CREATE)
      expect(errorsOf(response)).toEqual([
        expect.objectContaining({
          code: 'REQUIRED',
          source: { pointer: NAME_POINTER }
        }),
        expect.objectContaining({
          code: 'REQUIRED',
          source: { pointer: ORGANISATION_POINTER }
        })
      ])
    })

    test.each([
      ['an unknown internal ID', UNKNOWN_ID],
      ['a name rather than an internal ID', 'DDTS'],
      ['an internal ID in capitals', UNKNOWN_ID.toUpperCase()],
      ['empty text', '']
    ])(
      'Reject an unknown Organisation: refuses %s with 404 UNKNOWN_ORGANISATION, and saves nothing',
      async (_description, organisationId) => {
        const response = await create(
          newDeliveryGroup({ name: 'Example Delivery Group' }, organisationId)
        )

        expect(response.statusCode).toBe(404)
        await expectResponseToMatchOpenApi(response, CREATE)
        expect(errorsOf(response)).toEqual([
          expect.objectContaining({
            code: 'UNKNOWN_ORGANISATION',
            detail: 'The Organisation does not exist',
            source: { pointer: ORGANISATION_POINTER }
          })
        ])
        expect(await total()).toBe(0)
      }
    )

    test('reports an unknown organisation before a name in use, as the rules order them', async () => {
      await createDeliveryGroup('Example Delivery Group')

      const response = await create(
        newDeliveryGroup({ name: 'Example Delivery Group' }, UNKNOWN_ID)
      )

      expect(response.statusCode).toBe(404)
      await expectResponseToMatchOpenApi(response, CREATE)
      expect(codesOf(response)).toEqual(['UNKNOWN_ORGANISATION'])
    })

    test.each([
      'Example Delivery Group',
      'example delivery group',
      'EXAMPLE DELIVERY GROUP'
    ])(
      'Delivery Group names are unique, ignoring case: refuses %s with 409 NAME_IN_USE',
      async (name) => {
        await createDeliveryGroup('Example Delivery Group')

        const response = await create(
          newDeliveryGroup({ name }, organisation.id)
        )

        expect(response.statusCode).toBe(409)
        await expectResponseToMatchOpenApi(response, CREATE)
        expect(errorsOf(response)).toEqual([
          expect.objectContaining({
            code: 'NAME_IN_USE',
            detail: 'The name is already in use',
            source: { pointer: NAME_POINTER }
          })
        ])
        expect(await total()).toBe(1)
      }
    )

    test('Delivery Group names are unique across organisations, not only within one', async () => {
      const otherOrganisation = await createOrganisation('Other Organisation')
      await createDeliveryGroup('Example Delivery Group')

      const response = await create(
        newDeliveryGroup(
          { name: 'Example delivery group' },
          otherOrganisation.id
        )
      )

      expect(response.statusCode).toBe(409)
      await expectResponseToMatchOpenApi(response, CREATE)
      expect(codesOf(response)).toEqual(['NAME_IN_USE'])
    })

    test('creates only one of 2 delivery groups with the same name created at once', async () => {
      const responses = await Promise.all([
        create(
          newDeliveryGroup({ name: 'Example Delivery Group' }, organisation.id)
        ),
        create(
          newDeliveryGroup({ name: 'EXAMPLE DELIVERY GROUP' }, organisation.id)
        )
      ])

      expect(responses.map(({ statusCode }) => statusCode).sort()).toEqual([
        201, 409
      ])
      for (const response of responses) {
        await expectResponseToMatchOpenApi(response, CREATE)
      }
      expect(await total()).toBe(1)
    })

    test('An Organisation can have several Delivery Groups', async () => {
      const names = ['First Delivery Group', 'Second Delivery Group', 'Third']
      for (const name of names) {
        await createDeliveryGroup(name)
      }

      const { data } = bodyOf(await list())

      expect(data).toHaveLength(names.length)
      for (const deliveryGroup of data) {
        expect(deliveryGroup.relationships.organisation).toEqual(
          organisationLinkage(organisation.id)
        )
      }
    })

    test('An Organisation need not have Delivery Groups: one with none is read as it is', async () => {
      const withNone = await createOrganisation('Example Agency')
      await createDeliveryGroup('Example Delivery Group')

      const response = await send({
        method: 'GET',
        url: `${ORGANISATIONS_ADDRESS}/${withNone.id}`,
        userRoles: [roles.catalogueUser]
      })

      expect(response.statusCode).toBe(200)
      await expectResponseToMatchOpenApi(response, {
        method: 'GET',
        path: '/v1/organisations/{organisationId}'
      })
      expect(bodyOf(response).data).toEqual(withNone)
      const { data } = bodyOf(await list())
      expect(
        data.filter(
          ({ relationships }) =>
            relationships.organisation.data.id === withNone.id
        )
      ).toEqual([])
    })

    test.each([
      ['a name over 200 characters', { name: 'N'.repeat(201) }, NAME_POINTER],
      [
        'a description over 2,000 characters',
        { name: 'Example Delivery Group', description: 'D'.repeat(2001) },
        DESCRIPTION_POINTER
      ]
    ])(
      'refuses %s with 400 TOO_LONG',
      async (_description, attributes, pointer) => {
        const response = await create(
          newDeliveryGroup(attributes, organisation.id)
        )

        expect(response.statusCode).toBe(400)
        await expectResponseToMatchOpenApi(response, CREATE)
        expect(errorsOf(response)).toEqual([
          expect.objectContaining({ code: 'TOO_LONG', source: { pointer } })
        ])
      }
    )

    test('refuses a name that would show reversed with 400 INVALID_FORMAT', async () => {
      const response = await create(
        newDeliveryGroup({ name: 'Example \u202EGroup' }, organisation.id)
      )

      expect(response.statusCode).toBe(400)
      await expectResponseToMatchOpenApi(response, CREATE)
      expect(errorsOf(response)).toEqual([
        expect.objectContaining({
          code: 'INVALID_FORMAT',
          source: { pointer: NAME_POINTER }
        })
      ])
    })

    test('refuses an organisation linkage of another type with 400 INVALID_FORMAT', async () => {
      const response = await create({
        ...newDeliveryGroup({ name: 'Example Delivery Group' }, UNKNOWN_ID),
        relationships: {
          organisation: { data: { type: 'people', id: organisation.id } }
        }
      })

      expect(response.statusCode).toBe(400)
      await expectResponseToMatchOpenApi(response, CREATE)
      expect(errorsOf(response)).toEqual([
        expect.objectContaining({
          code: 'INVALID_FORMAT',
          source: { pointer: `${ORGANISATION_POINTER}/data/type` }
        })
      ])
    })

    test('refuses a client-generated id with 403 READ_ONLY', async () => {
      const response = await create({
        ...newDeliveryGroup(
          { name: 'Example Delivery Group' },
          organisation.id
        ),
        id: UNKNOWN_ID
      })

      expect(response.statusCode).toBe(403)
      await expectResponseToMatchOpenApi(response, CREATE)
      expect(errorsOf(response)).toEqual([
        expect.objectContaining({
          code: 'READ_ONLY',
          source: { pointer: '/data/id' }
        })
      ])
      expect(await total()).toBe(0)
    })

    test('refuses another type with 409 ID_MISMATCH', async () => {
      const response = await create({
        ...newDeliveryGroup(
          { name: 'Example Delivery Group' },
          organisation.id
        ),
        type: 'organisations'
      })

      expect(response.statusCode).toBe(409)
      await expectResponseToMatchOpenApi(response, CREATE)
      expect(errorsOf(response)).toEqual([
        expect.objectContaining({
          code: 'ID_MISMATCH',
          source: { pointer: '/data/type' }
        })
      ])
    })

    test.each([
      [
        'attribute',
        (data) => ({
          ...data,
          attributes: { ...data.attributes, colour: 'x' }
        }),
        '/data/attributes/colour'
      ],
      [
        'relationship',
        (data) => ({
          ...data,
          relationships: { ...data.relationships, owner: { data: null } }
        }),
        '/data/relationships/owner'
      ],
      ['member of data', (data) => ({ ...data, meta: {} }), '/data/meta']
    ])(
      'refuses an unknown %s with 400 UNKNOWN_MEMBER, never ignoring it',
      async (_description, withUnknown, pointer) => {
        const response = await create(
          withUnknown(
            newDeliveryGroup(
              { name: 'Example Delivery Group' },
              organisation.id
            )
          )
        )

        expect(response.statusCode).toBe(400)
        await expectResponseToMatchOpenApi(response, CREATE)
        expect(errorsOf(response)).toEqual([
          expect.objectContaining({
            code: 'UNKNOWN_MEMBER',
            source: { pointer }
          })
        ])
      }
    )
  })

  describe('reading delivery groups', () => {
    test('lists them by name, A to Z, ignoring case, with the page’s links and meta', async () => {
      for (const name of ['beta group', 'Alpha Group', 'Gamma Group']) {
        await createDeliveryGroup(name)
      }

      const response = await list()

      expect(response.statusCode).toBe(200)
      await expectResponseToMatchOpenApi(response, LIST)
      expect(response.headers['cache-control']).toBe(NO_STORE)
      const body = bodyOf(response)
      expect(body.data.map(({ attributes }) => attributes.name)).toEqual([
        'Alpha Group',
        'beta group',
        'Gamma Group'
      ])
      expect(body.meta).toEqual({
        total: 3,
        page: { number: 1, size: 10, totalPages: 1 }
      })
      expect(body.links).toEqual({
        self: '/v1/delivery-groups?page%5Bnumber%5D=1&page%5Bsize%5D=10',
        first: '/v1/delivery-groups?page%5Bnumber%5D=1&page%5Bsize%5D=10',
        prev: null,
        next: null,
        last: '/v1/delivery-groups?page%5Bnumber%5D=1&page%5Bsize%5D=10'
      })
    })

    test('gives each delivery group as it reads one', async () => {
      const created = await createDeliveryGroup('Example Delivery Group', {
        description: 'A made-up delivery group'
      })

      const response = await list()

      await expectResponseToMatchOpenApi(response, LIST)
      expect(bodyOf(response).data).toEqual([created])
    })

    test('lists a page at a time', async () => {
      for (const name of ['A Group', 'B Group', 'C Group']) {
        await createDeliveryGroup(name)
      }

      const response = await list('?page[number]=2&page[size]=2')

      expect(response.statusCode).toBe(200)
      await expectResponseToMatchOpenApi(response, LIST)
      const body = bodyOf(response)
      expect(body.data.map(({ attributes }) => attributes.name)).toEqual([
        'C Group'
      ])
      expect(body.meta.page).toEqual({ number: 2, size: 2, totalPages: 2 })
      expect(body.links.prev).toBe(
        '/v1/delivery-groups?page%5Bnumber%5D=1&page%5Bsize%5D=2'
      )
      expect(body.links.next).toBeNull()
    })

    test('gives no delivery groups on a page past the last, with the total', async () => {
      await createDeliveryGroup('Example Delivery Group')

      const response = await list('?page[number]=5')

      expect(response.statusCode).toBe(200)
      await expectResponseToMatchOpenApi(response, LIST)
      expect(bodyOf(response)).toEqual(
        expect.objectContaining({
          data: [],
          meta: { total: 1, page: { number: 5, size: 10, totalPages: 1 } }
        })
      )
    })

    test('gives an empty list when there are none', async () => {
      const response = await list()

      expect(response.statusCode).toBe(200)
      await expectResponseToMatchOpenApi(response, LIST)
      expect(bodyOf(response).data).toEqual([])
    })

    test.each([
      ['page[number]', '0'],
      ['page[size]', '101'],
      ['sort', 'name'],
      ['filter[organisation]', UNKNOWN_ID]
    ])(
      'refuses %s=%s with 400 INVALID_QUERY_PARAMETER',
      async (parameter, value) => {
        const response = await list(
          `?${new URLSearchParams({ [parameter]: value })}`
        )

        expect(response.statusCode).toBe(400)
        await expectResponseToMatchOpenApi(response, LIST)
        expect(errorsOf(response)).toEqual([
          expect.objectContaining({
            code: 'INVALID_QUERY_PARAMETER',
            source: { parameter }
          })
        ])
      }
    )

    test('reads one, with its revision as its ETag', async () => {
      const created = await createDeliveryGroup('Example Delivery Group')

      const response = await read(created.id)

      expect(response.statusCode).toBe(200)
      await expectResponseToMatchOpenApi(response, READ)
      expect(bodyOf(response)).toEqual({ data: created })
      expect(response.headers.etag).toBe('"1"')
      expect(response.headers['cache-control']).toBe(NO_STORE)
    })

    test('answers 304 with no body when it is still at the revision in If-None-Match', async () => {
      const created = await createDeliveryGroup('Example Delivery Group')

      const response = await read(created.id, {
        headers: { 'if-none-match': '"1"' }
      })

      expect(response.statusCode).toBe(304)
      await expectResponseToMatchOpenApi(response, READ)
      expect(response.headers.etag).toBe('"1"')
    })

    test.each([
      ['an unknown internal ID', UNKNOWN_ID],
      ['an internal ID in capitals', UNKNOWN_ID.toUpperCase()],
      ['a name', 'Example']
    ])('refuses %s with 404 NOT_FOUND', async (_description, id) => {
      const response = await read(id)

      expect(response.statusCode).toBe(404)
      await expectResponseToMatchOpenApi(response, READ)
      expect(codesOf(response)).toEqual(['NOT_FOUND'])
    })

    test('refuses a query parameter when reading one with 400 INVALID_QUERY_PARAMETER', async () => {
      const created = await createDeliveryGroup('Example Delivery Group')

      const response = await send({
        method: 'GET',
        url: `${addressOf(created.id)}?include=organisation`,
        userRoles: [roles.catalogueUser]
      })

      expect(response.statusCode).toBe(400)
      await expectResponseToMatchOpenApi(response, READ)
      expect(codesOf(response)).toEqual(['INVALID_QUERY_PARAMETER'])
    })

    test.each([
      ['a catalogue user', [roles.catalogueUser]],
      ['a data steward', [roles.dataSteward]],
      ['a catalogue administrator', [roles.administrator]]
    ])('lets %s list and read them', async (_user, userRoles) => {
      const created = await createDeliveryGroup('Example Delivery Group')

      const listed = await list('', { userRoles })
      const readOne = await read(created.id, { userRoles })

      expect(listed.statusCode).toBe(200)
      await expectResponseToMatchOpenApi(listed, LIST)
      expect(bodyOf(listed).data).toEqual([created])
      expect(readOne.statusCode).toBe(200)
      await expectResponseToMatchOpenApi(readOne, READ)
    })

    test('refuses to list or read them with no token, with 401', async () => {
      const created = await createDeliveryGroup('Example Delivery Group')

      const listed = await list('', { userRoles: null })
      const readOne = await read(created.id, { userRoles: null })

      expect(listed.statusCode).toBe(401)
      await expectResponseToMatchOpenApi(listed, LIST)
      expect(readOne.statusCode).toBe(401)
      await expectResponseToMatchOpenApi(readOne, READ)
    })

    test.each(NO_CATALOGUE_ROLE)(
      'refuses to let a user with %s list or read them, with 403 FORBIDDEN',
      async (_scenario, userRoles) => {
        const created = await createDeliveryGroup('Example Delivery Group')

        const listed = await list('', { userRoles })
        const readOne = await read(created.id, { userRoles })

        expect(listed.statusCode).toBe(403)
        await expectResponseToMatchOpenApi(listed, LIST)
        expect(codesOf(listed)).toEqual(['FORBIDDEN'])
        expect(readOne.statusCode).toBe(403)
        await expectResponseToMatchOpenApi(readOne, READ)
        expect(codesOf(readOne)).toEqual(['FORBIDDEN'])
      }
    )
  })

  describe('S04 Rename a Delivery Group', () => {
    test('Rename a Delivery Group: its organisation is unchanged, and who changed it is recorded', async () => {
      const deliveryGroup = await createDeliveryGroup(
        'Example Delivery Group',
        {
          description: 'A made-up delivery group'
        }
      )

      const response = await change(deliveryGroup, {
        attributes: { name: 'Example Livestock Delivery Group' }
      })

      expect(response.statusCode).toBe(200)
      await expectResponseToMatchOpenApi(response, CHANGE)
      expect(response.headers.etag).toBe('"2"')
      expect(bodyOf(response).data).toEqual({
        ...deliveryGroup,
        attributes: {
          name: 'Example Livestock Delivery Group',
          description: 'A made-up delivery group'
        },
        relationships: { organisation: organisationLinkage(organisation.id) },
        meta: {
          systemCreatedDateTime: deliveryGroup.meta.systemCreatedDateTime,
          systemUpdatedDateTime: expect.stringMatching(ISO_DATE_TIME),
          systemRevisionNumber: 2
        }
      })
      expect(await currentOf(deliveryGroup)).toEqual(bodyOf(response).data)
      const stored = await storedDeliveryGroup(deliveryGroup.id)
      expect(stored.systemUpdatedByUserId).toBe(testUser.oid)
    })

    test('S07 Renaming a Delivery Group keeps its links: a data asset linked to it finds it by its new name', async () => {
      const deliveryGroup = await createDeliveryGroup('Example Delivery Group')
      const dataAsset = {
        ...validDocument(collectionNames.dataAssets),
        deliveryGroupId: idFromText(deliveryGroup.id)
      }
      await server.db
        .collection(collectionNames.dataAssets)
        .insertOne(dataAsset)

      const response = await change(deliveryGroup, {
        attributes: { name: 'Example Renamed Delivery Group' }
      })

      expect(response.statusCode).toBe(200)
      const linked = await server.db
        .collection(collectionNames.dataAssets)
        .findOne({ _id: dataAsset._id })
      const linkedGroup = await read(linked.deliveryGroupId.toHexString())
      expect(bodyOf(linkedGroup).data.attributes.name).toBe(
        'Example Renamed Delivery Group'
      )
    })

    test('changes its description, and removes it when sent as null', async () => {
      const deliveryGroup = await createDeliveryGroup(
        'Example Delivery Group',
        {
          description: 'A made-up delivery group'
        }
      )

      const changed = await change(deliveryGroup, {
        attributes: { description: 'Another made-up delivery group' }
      })
      const removed = await change(bodyOf(changed).data, {
        attributes: { description: null }
      })

      expect(changed.statusCode).toBe(200)
      await expectResponseToMatchOpenApi(changed, CHANGE)
      expect(bodyOf(changed).data.attributes.description).toBe(
        'Another made-up delivery group'
      )
      expect(removed.statusCode).toBe(200)
      await expectResponseToMatchOpenApi(removed, CHANGE)
      expect(bodyOf(removed).data.attributes).toEqual({
        name: 'Example Delivery Group'
      })
      expect(await storedDeliveryGroup(deliveryGroup.id)).not.toHaveProperty(
        'description'
      )
    })

    test.each([
      'Other Delivery Group',
      'other delivery group',
      'OTHER DELIVERY GROUP'
    ])(
      'Rename to another Delivery Group’s name is rejected, ignoring case: refuses %s with 409 NAME_IN_USE',
      async (name) => {
        await createDeliveryGroup('Other Delivery Group')
        const deliveryGroup = await createDeliveryGroup(
          'Example Delivery Group'
        )

        const response = await change(deliveryGroup, { attributes: { name } })

        expect(response.statusCode).toBe(409)
        await expectResponseToMatchOpenApi(response, CHANGE)
        expect(errorsOf(response)).toEqual([
          expect.objectContaining({
            code: 'NAME_IN_USE',
            source: { pointer: NAME_POINTER }
          })
        ])
        expect(await currentOf(deliveryGroup)).toEqual(deliveryGroup)
      }
    )

    test('saves only one of 2 renames to the same name at once, refusing the other with 409 NAME_IN_USE', async () => {
      const first = await createDeliveryGroup('First Delivery Group')
      const second = await createDeliveryGroup('Second Delivery Group')

      const responses = await Promise.all([
        change(first, { attributes: { name: 'Same Name Group' } }),
        change(second, { attributes: { name: 'SAME NAME GROUP' } })
      ])

      expect(responses.map(({ statusCode }) => statusCode).sort()).toEqual([
        200, 409
      ])
      for (const response of responses) {
        await expectResponseToMatchOpenApi(response, CHANGE)
      }
      const names = bodyOf(await list()).data.map(
        ({ attributes }) => attributes.name
      )
      expect(
        names.filter((name) => name.toLowerCase() === 'same name group')
      ).toHaveLength(1)
    })

    test('renames a delivery group to its own name in another case', async () => {
      const deliveryGroup = await createDeliveryGroup('Example delivery group')

      const response = await change(deliveryGroup, {
        attributes: { name: 'Example Delivery Group' }
      })

      expect(response.statusCode).toBe(200)
      await expectResponseToMatchOpenApi(response, CHANGE)
      expect(bodyOf(response).data.attributes.name).toBe(
        'Example Delivery Group'
      )
    })

    test('D40: keeps the revision when the change sends the values it already has', async () => {
      const deliveryGroup = await createDeliveryGroup('Example Delivery Group')

      const response = await change(deliveryGroup, {
        attributes: { name: 'Example Delivery Group', description: null }
      })

      expect(response.statusCode).toBe(200)
      await expectResponseToMatchOpenApi(response, CHANGE)
      expect(response.headers.etag).toBe('"1"')
      expect(bodyOf(response).data).toEqual(deliveryGroup)
      const stored = await storedDeliveryGroup(deliveryGroup.id)
      expect(stored.systemRevisionNumber).toBe(1)
    })

    test('D40: changes nothing when the change sends no attributes', async () => {
      const deliveryGroup = await createDeliveryGroup('Example Delivery Group')

      const response = await change(deliveryGroup, {})

      expect(response.statusCode).toBe(200)
      await expectResponseToMatchOpenApi(response, CHANGE)
      expect(bodyOf(response).data).toEqual(deliveryGroup)
    })

    test('leaves a blank description as it was: it counts as not sent', async () => {
      const deliveryGroup = await createDeliveryGroup(
        'Example Delivery Group',
        {
          description: 'Kept'
        }
      )

      const response = await change(deliveryGroup, {
        attributes: { description: '  ' }
      })

      expect(response.statusCode).toBe(200)
      await expectResponseToMatchOpenApi(response, CHANGE)
      expect(bodyOf(response).data.attributes.description).toBe('Kept')
    })

    test.each([
      ['a null name', { name: null }],
      ['a blank name', { name: '  ' }]
    ])(
      'refuses %s with 400 REQUIRED, because it cannot be removed',
      async (_description, attributes) => {
        const deliveryGroup = await createDeliveryGroup(
          'Example Delivery Group'
        )

        const response = await change(deliveryGroup, { attributes })

        expect(response.statusCode).toBe(400)
        await expectResponseToMatchOpenApi(response, CHANGE)
        expect(errorsOf(response)).toEqual([
          expect.objectContaining({
            code: 'REQUIRED',
            source: { pointer: NAME_POINTER }
          })
        ])
        expect(await currentOf(deliveryGroup)).toEqual(deliveryGroup)
      }
    )

    test.each([
      [
        'another organisation',
        () => ({
          attributes: { name: 'Example Renamed Delivery Group' },
          relationships: { organisation: organisationLinkage(UNKNOWN_ID) }
        })
      ],
      [
        'its own organisation',
        () => ({
          attributes: { name: 'Example Renamed Delivery Group' },
          relationships: { organisation: organisationLinkage(organisation.id) }
        })
      ],
      [
        'only its organisation, with no attributes',
        () => ({
          relationships: { organisation: organisationLinkage(organisation.id) }
        })
      ],
      [
        'a null organisation',
        () => ({ relationships: { organisation: { data: null } } })
      ]
    ])(
      'its organisation never changes: refuses %s with 403 READ_ONLY',
      async (_description, members) => {
        const deliveryGroup = await createDeliveryGroup(
          'Example Delivery Group'
        )

        const response = await change(deliveryGroup, members())

        expect(response.statusCode).toBe(403)
        await expectResponseToMatchOpenApi(response, CHANGE)
        expect(errorsOf(response)).toEqual([
          expect.objectContaining({
            code: 'READ_ONLY',
            source: { pointer: ORGANISATION_POINTER }
          })
        ])
        expect(await currentOf(deliveryGroup)).toEqual(deliveryGroup)
      }
    )

    test.each([
      [
        'a name over 200 characters',
        'TOO_LONG',
        { name: 'N'.repeat(201) },
        NAME_POINTER
      ],
      [
        'a name that would show reversed',
        'INVALID_FORMAT',
        { name: 'Example \u202EGroup' },
        NAME_POINTER
      ],
      [
        'a description over 2,000 characters',
        'TOO_LONG',
        { description: 'D'.repeat(2001) },
        DESCRIPTION_POINTER
      ]
    ])(
      'refuses %s on a change with 400 %s',
      async (_description, code, attributes, pointer) => {
        const deliveryGroup = await createDeliveryGroup(
          'Example Delivery Group'
        )

        const response = await change(deliveryGroup, { attributes })

        expect(response.statusCode).toBe(400)
        await expectResponseToMatchOpenApi(response, CHANGE)
        expect(errorsOf(response)).toEqual([
          expect.objectContaining({ code, source: { pointer } })
        ])
        expect(await currentOf(deliveryGroup)).toEqual(deliveryGroup)
      }
    )

    test('refuses an unknown member with 400 UNKNOWN_MEMBER', async () => {
      const deliveryGroup = await createDeliveryGroup('Example Delivery Group')

      const response = await change(deliveryGroup, {
        attributes: { systemRevisionNumber: 9 }
      })

      expect(response.statusCode).toBe(400)
      await expectResponseToMatchOpenApi(response, CHANGE)
      expect(codesOf(response)).toEqual(['UNKNOWN_MEMBER'])
    })

    test.each([
      ['an id', { id: UNKNOWN_ID }, '/data/id'],
      ['a type', { type: 'organisations' }, '/data/type']
    ])(
      'refuses %s that is not the address’s with 409 ID_MISMATCH',
      async (_description, member, pointer) => {
        const deliveryGroup = await createDeliveryGroup(
          'Example Delivery Group'
        )

        const response = await change(deliveryGroup, {
          attributes: { name: 'Example Renamed Delivery Group' },
          ...member
        })

        expect(response.statusCode).toBe(409)
        await expectResponseToMatchOpenApi(response, CHANGE)
        expect(errorsOf(response)).toEqual([
          expect.objectContaining({ code: 'ID_MISMATCH', source: { pointer } })
        ])
        expect(await currentOf(deliveryGroup)).toEqual(deliveryGroup)
      }
    )

    test.each([
      ['an unknown internal ID', UNKNOWN_ID],
      ['a name', 'Example']
    ])('refuses to change %s with 404 NOT_FOUND', async (_description, id) => {
      const response = await send({
        method: 'PATCH',
        url: addressOf(id),
        payload: { data: { type: 'deliveryGroups', id } },
        headers: { 'if-match': '"1"' }
      })

      expect(response.statusCode).toBe(404)
      await expectResponseToMatchOpenApi(response, CHANGE)
      expect(codesOf(response)).toEqual(['NOT_FOUND'])
    })

    test('refuses a rename with 404 NOT_FOUND when the delivery group is gone by the time it saves', async () => {
      const deliveryGroup = await createDeliveryGroup('Example Delivery Group')
      const collection = server.db.collection(collectionNames.deliveryGroups)
      const { findOneAndUpdate } = Object.getPrototypeOf(collection)
      vi.spyOn(
        Object.getPrototypeOf(collection),
        'findOneAndUpdate'
      ).mockImplementation(async function (...parameters) {
        await collection.deleteOne({ _id: idFromText(deliveryGroup.id) })
        return findOneAndUpdate.apply(this, parameters)
      })

      const response = await change(deliveryGroup, {
        attributes: { name: 'Example Renamed Delivery Group' }
      })

      expect(response.statusCode).toBe(404)
      await expectResponseToMatchOpenApi(response, CHANGE)
      expect(codesOf(response)).toEqual(['NOT_FOUND'])
    })
  })

  describe('safe concurrent editing (ETag and If-Match)', () => {
    test('checks a change against the primary’s copy, so a secondary that is behind cannot give an old revision', async () => {
      const deliveryGroup = await createDeliveryGroup('Example Delivery Group')
      const findOne = vi.spyOn(
        Object.getPrototypeOf(
          server.db.collection(collectionNames.deliveryGroups)
        ),
        'findOne'
      )

      const response = await change(deliveryGroup, {
        attributes: { name: 'Example Renamed Delivery Group' }
      })

      expect(response.statusCode).toBe(200)
      await expectResponseToMatchOpenApi(response, CHANGE)
      expect(findOne).toHaveBeenCalledWith(
        { _id: idFromText(deliveryGroup.id) },
        expect.objectContaining({ readPreference: ReadPreference.PRIMARY })
      )
    })
    test('refuses a change without If-Match with 428 REVISION_REQUIRED', async () => {
      const deliveryGroup = await createDeliveryGroup('Example Delivery Group')

      const response = await change(
        deliveryGroup,
        { attributes: { name: 'Example Renamed Delivery Group' } },
        { headers: {} }
      )

      expect(response.statusCode).toBe(428)
      await expectResponseToMatchOpenApi(response, CHANGE)
      expect(codesOf(response)).toEqual(['REVISION_REQUIRED'])
      expect(await currentOf(deliveryGroup)).toEqual(deliveryGroup)
    })

    test('refuses a change someone else saved first with 412 REVISION_MISMATCH, and saves nothing', async () => {
      const deliveryGroup = await createDeliveryGroup('Example Delivery Group')
      const first = await change(deliveryGroup, {
        attributes: { name: 'First change' }
      })
      expect(first.statusCode).toBe(200)

      const second = await change(deliveryGroup, {
        attributes: { name: 'Second change' }
      })

      expect(second.statusCode).toBe(412)
      await expectResponseToMatchOpenApi(second, CHANGE)
      expect(errorsOf(second)).toEqual([
        expect.objectContaining({
          code: 'REVISION_MISMATCH',
          detail: 'Someone else has saved a change since you opened this page'
        })
      ])
      expect((await currentOf(deliveryGroup)).attributes.name).toBe(
        'First change'
      )
    })

    test('refuses with 412 REVISION_MISMATCH when someone else saves between the read and the write', async () => {
      const deliveryGroup = await createDeliveryGroup('Example Delivery Group')
      const collection = server.db.collection(collectionNames.deliveryGroups)
      const { findOneAndUpdate } = Object.getPrototypeOf(collection)
      vi.spyOn(
        Object.getPrototypeOf(collection),
        'findOneAndUpdate'
      ).mockImplementation(async function (...parameters) {
        await collection.updateOne(
          { _id: idFromText(deliveryGroup.id) },
          { $inc: { systemRevisionNumber: 1 } }
        )
        return findOneAndUpdate.apply(this, parameters)
      })

      const response = await change(deliveryGroup, {
        attributes: { name: 'Example Renamed Delivery Group' }
      })

      expect(response.statusCode).toBe(412)
      await expectResponseToMatchOpenApi(response, CHANGE)
      expect(codesOf(response)).toEqual(['REVISION_MISMATCH'])
      vi.restoreAllMocks()
      expect((await currentOf(deliveryGroup)).attributes.name).toBe(
        'Example Delivery Group'
      )
    })

    test.each([
      ['a wildcard', '*'],
      ['a weak tag', 'W/"1"'],
      ['a list of tags', '"1", "2"'],
      ['a revision without quotes', '1']
    ])(
      'refuses If-Match holding %s with 412 REVISION_MISMATCH',
      async (_description, ifMatch) => {
        const deliveryGroup = await createDeliveryGroup(
          'Example Delivery Group'
        )

        const response = await change(
          deliveryGroup,
          { attributes: { name: 'Example Renamed Delivery Group' } },
          { headers: { 'if-match': ifMatch } }
        )

        expect(response.statusCode).toBe(412)
        await expectResponseToMatchOpenApi(response, CHANGE)
        expect(codesOf(response)).toEqual(['REVISION_MISMATCH'])
      }
    )

    test('gives each change’s new revision as its ETag, for the next change', async () => {
      const deliveryGroup = await createDeliveryGroup('Example Delivery Group')

      const first = await change(deliveryGroup, {
        attributes: { name: 'First' }
      })
      const second = await change(bodyOf(first).data, {
        attributes: { name: 'Second' }
      })

      expect(first.headers.etag).toBe('"2"')
      expect(second.statusCode).toBe(200)
      expect(second.headers.etag).toBe('"3"')
      await expectResponseToMatchOpenApi(first, CHANGE)
      await expectResponseToMatchOpenApi(second, CHANGE)
    })
  })

  describe('who can create and change delivery groups', () => {
    test('refuses to create or change one with no token, with 401', async () => {
      const deliveryGroup = await createDeliveryGroup('Example Delivery Group')

      const created = await create(
        newDeliveryGroup({ name: 'New Delivery Group' }, organisation.id),
        { userRoles: null }
      )
      const changed = await change(
        deliveryGroup,
        { attributes: { name: 'Renamed Delivery Group' } },
        { userRoles: null }
      )

      expect(created.statusCode).toBe(401)
      await expectResponseToMatchOpenApi(created, CREATE)
      expect(changed.statusCode).toBe(401)
      await expectResponseToMatchOpenApi(changed, CHANGE)
      expect(await total()).toBe(1)
      expect(await currentOf(deliveryGroup)).toEqual(deliveryGroup)
    })

    test.each([...NO_CATALOGUE_ROLE, ...NOT_ADMINISTRATORS])(
      'refuses to let %s create or change one, with 403 FORBIDDEN',
      async (_user, userRoles) => {
        const deliveryGroup = await createDeliveryGroup(
          'Example Delivery Group'
        )

        const created = await create(
          newDeliveryGroup({ name: 'New Delivery Group' }, organisation.id),
          { userRoles }
        )
        const changed = await change(
          deliveryGroup,
          { attributes: { name: 'Renamed Delivery Group' } },
          { userRoles }
        )

        expect(created.statusCode).toBe(403)
        await expectResponseToMatchOpenApi(created, CREATE)
        expect(codesOf(created)).toEqual(['FORBIDDEN'])
        expect(changed.statusCode).toBe(403)
        await expectResponseToMatchOpenApi(changed, CHANGE)
        expect(codesOf(changed)).toEqual(['FORBIDDEN'])
        expect(await total()).toBe(1)
        expect(await currentOf(deliveryGroup)).toEqual(deliveryGroup)
      }
    )

    test('lets a catalogue administrator who is also a data steward create and change one', async () => {
      const userRoles = [roles.dataSteward, roles.administrator]

      const created = await create(
        newDeliveryGroup({ name: 'Example Delivery Group' }, organisation.id),
        { userRoles }
      )
      const changed = await change(
        bodyOf(created).data,
        { attributes: { name: 'Example Renamed Delivery Group' } },
        { userRoles }
      )

      expect(created.statusCode).toBe(201)
      await expectResponseToMatchOpenApi(created, CREATE)
      expect(changed.statusCode).toBe(200)
      await expectResponseToMatchOpenApi(changed, CHANGE)
    })

    test('has no way to delete a delivery group', async () => {
      const deliveryGroup = await createDeliveryGroup('Example Delivery Group')

      const response = await send({
        method: 'DELETE',
        url: addressOf(deliveryGroup.id)
      })

      // DELETE isn't in the OpenAPI document, so its 404 is the shared one
      expect(response.statusCode).toBe(404)
      await expectErrorToMatchOpenApi(response, 'NotFound')
      expect(await currentOf(deliveryGroup)).toEqual(deliveryGroup)
    })
  })
})

describe('#delivery groups rate limit', () => {
  let server

  beforeAll(async () => {
    server = await startServer({ RATE_LIMIT_CHANGES_PER_MINUTE: '2' })
  })

  afterAll(async () => {
    await stopServer(server)
  })

  test('counts creating and changing a delivery group as changes, refusing one over the limit with 429', async () => {
    const headers = {
      'content-type': JSON_API,
      ...(await bearerHeaders([roles.administrator]))
    }
    const organisationCreated = await server.inject({
      method: 'POST',
      url: ORGANISATIONS_ADDRESS,
      headers,
      payload: JSON.stringify({
        data: {
          type: 'organisations',
          attributes: { name: 'Example Digital Services' },
          relationships: {
            organisationType: {
              data: { type: 'organisationTypes', id: 'EXECUTIVE_AGENCY' }
            }
          }
        }
      })
    })
    const created = await server.inject({
      method: 'POST',
      url: LIST_ADDRESS,
      headers,
      payload: JSON.stringify({
        data: newDeliveryGroup(
          { name: 'Example Delivery Group' },
          bodyOf(organisationCreated).data.id
        )
      })
    })
    const { id } = bodyOf(created).data

    const changed = await server.inject({
      method: 'PATCH',
      url: addressOf(id),
      headers: { ...headers, 'if-match': '"1"' },
      payload: JSON.stringify({
        data: { type: 'deliveryGroups', id, attributes: { name: 'Renamed' } }
      })
    })

    expect(created.statusCode).toBe(201)
    expect(changed.statusCode).toBe(429)
    await expectResponseToMatchOpenApi(changed, CHANGE)
    expect(changed.headers['retry-after']).toMatch(/^\d+$/)
  })
})

describe('#delivery groups logs', () => {
  let server
  let lines
  let organisationId

  // Captures what the service writes to stdout, as CDP's log sidecar reads it
  function captureLogLines() {
    const captured = []
    vi.spyOn(process.stdout, 'write').mockImplementation((chunk) => {
      captured.push(...String(chunk).split('\n').filter(Boolean))
      return true
    })
    return captured
  }

  function logLines(message) {
    return lines
      .map((line) => JSON.parse(line))
      .filter((line) => line.message === message)
  }

  function auditEventsFor(action) {
    return lines
      .map((line) => JSON.parse(line))
      .filter(
        (line) => line['log.level'] === 'audit' && line.event?.action === action
      )
  }

  async function administratorHeaders() {
    return {
      'content-type': JSON_API,
      ...(await bearerHeaders([roles.administrator]))
    }
  }

  beforeAll(async () => {
    server = await startServer({
      LOG_ENABLED: 'true',
      LOG_FORMAT: 'ecs',
      LOG_LEVEL: 'info'
    })
    const created = await server.inject({
      method: 'POST',
      url: ORGANISATIONS_ADDRESS,
      headers: await administratorHeaders(),
      payload: JSON.stringify({
        data: {
          type: 'organisations',
          attributes: { name: 'Example Digital Services' },
          relationships: {
            organisationType: {
              data: { type: 'organisationTypes', id: 'EXECUTIVE_AGENCY' }
            }
          }
        }
      })
    })
    organisationId = bodyOf(created).data.id
  })

  beforeEach(() => {
    lines = captureLogLines()
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  afterAll(async () => {
    await stopServer(server)
  })

  async function createGroup(name) {
    const created = await server.inject({
      method: 'POST',
      url: LIST_ADDRESS,
      headers: await administratorHeaders(),
      payload: JSON.stringify({
        data: newDeliveryGroup(
          { name, description: 'Private looking description' },
          organisationId
        )
      })
    })
    expect(created.statusCode).toBe(201)
    await expectResponseToMatchOpenApi(created, CREATE)
    return bodyOf(created).data
  }

  async function rename(id, ifMatch, name) {
    return server.inject({
      method: 'PATCH',
      url: addressOf(id),
      headers: { ...(await administratorHeaders()), 'if-match': ifMatch },
      payload: JSON.stringify({
        data: { type: 'deliveryGroups', id, attributes: { name } }
      })
    })
  }

  test('logs one line when a delivery group is created: its ID, never its name, description or who created it', async () => {
    const deliveryGroup = await createGroup('Private Looking Group')
    expect(deliveryGroup.attributes.name).toBe('Private Looking Group')

    const created = logLines('Delivery group created')
    expect(created).toEqual([
      expect.objectContaining({
        'log.level': 'info',
        event: {
          category: ['database'],
          type: ['change'],
          action: 'delivery-group-created',
          outcome: 'success'
        },
        deliveryGroup: { id: deliveryGroup.id }
      })
    ])
    // BQ25 allows a user's Entra Object ID in security events only: who
    // created it is in the record, and in the audit event
    expect(created[0]).not.toHaveProperty('user')
    expect(lines.join('\n')).not.toMatch(/Private Looking|Private looking/)
  })

  test('sends one audit event when a delivery group is created or renamed: its ID, who did it and the role they acted in, never its name', async () => {
    const deliveryGroup = await createGroup('Private Looking Audited Group')
    await rename(deliveryGroup.id, '"1"', 'Private Audited Name')

    for (const action of ['delivery-group-created', 'delivery-group-changed']) {
      expect(auditEventsFor(action)).toEqual([
        expect.objectContaining({
          event: expect.objectContaining({ action, outcome: 'success' }),
          user: { id: testUser.oid, roles: ['CATALOGUE_ADMINISTRATOR'] },
          deliveryGroup: { id: deliveryGroup.id }
        })
      ])
    }
    expect(lines.join('\n')).not.toMatch(/Private Looking|Private Audited/)
  })

  test('logs one line when a delivery group is renamed: its ID, never its new name', async () => {
    const deliveryGroup = await createGroup('Example Delivery Group')

    const response = await rename(deliveryGroup.id, '"1"', 'Private Name')

    expect(response.statusCode).toBe(200)
    await expectResponseToMatchOpenApi(response, CHANGE)
    const changed = logLines('Delivery group changed')
    expect(changed).toEqual([
      expect.objectContaining({
        'log.level': 'info',
        event: {
          category: ['database'],
          type: ['change'],
          action: 'delivery-group-changed',
          outcome: 'success'
        },
        deliveryGroup: { id: deliveryGroup.id }
      })
    ])
    expect(changed[0]).not.toHaveProperty('user')
    expect(lines.join('\n')).not.toMatch(/Private Name/)
  })

  test('logs nothing as changed when a change changes nothing (D40)', async () => {
    const deliveryGroup = await createGroup('Unchanged Delivery Group')

    const response = await rename(
      deliveryGroup.id,
      '"1"',
      'Unchanged Delivery Group'
    )

    expect(response.statusCode).toBe(200)
    expect(logLines('Delivery group changed')).toEqual([])
  })

  test('answers 500 when saving a change fails for another reason, saves nothing, and logs which failure it was', async () => {
    const deliveryGroup = await createGroup('Failing Example Group')
    const collection = server.db.collection(collectionNames.deliveryGroups)
    vi.spyOn(
      Object.getPrototypeOf(collection),
      'findOneAndUpdate'
    ).mockRejectedValue(new TypeError('Made-up failure'))

    const response = await rename(deliveryGroup.id, '"1"', 'Renamed Group')

    expect(response.statusCode).toBe(500)
    await expectResponseToMatchOpenApi(response, CHANGE)
    expect(codesOf(response)).toEqual(['UNEXPECTED'])
    expect(logLines('Unexpected error')).toEqual([
      expect.objectContaining({
        'log.level': 'error',
        error: expect.objectContaining({ type: 'TypeError' })
      })
    ])
    expect(logLines('Delivery group changed')).toEqual([])
    vi.restoreAllMocks()
    const stored = await collection.findOne({
      _id: idFromText(deliveryGroup.id)
    })
    expect(stored.name).toBe('Failing Example Group')
  })

  test('logs a change against an old revision as a security event, with the user’s ID', async () => {
    const deliveryGroup = await createGroup('Other Example Group')

    const response = await rename(deliveryGroup.id, '"7"', 'Renamed Group')

    expect(response.statusCode).toBe(412)
    await expectResponseToMatchOpenApi(response, CHANGE)
    expect(
      logLines(
        'A change was refused because it was made against an old revision'
      )
    ).toEqual([
      expect.objectContaining({
        'log.level': 'warn',
        event: expect.objectContaining({
          type: ['denied'],
          reason: 'ERR_REVISION_MISMATCH'
        }),
        user: { id: testUser.oid }
      })
    ])
    expect(logLines('Delivery group changed')).toEqual([])
  })
})
