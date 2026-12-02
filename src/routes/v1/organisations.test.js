import { randomUUID } from 'node:crypto'
import { setTimeout as wait } from 'node:timers/promises'

import { ReadPreference } from 'mongodb'

import { MAX_ORGANISATIONS_IN_HIERARCHY } from '#/common/constants/limits.js'
import { roles } from '#/common/constants/roles.js'
import { collectionNames } from '#/database/collection-names.js'
import { idFromText, newId } from '#/repositories/ids.js'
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

const LIST_ADDRESS = '/v1/organisations'
const UNKNOWN_ID = '00000000-0000-4000-8000-0000000000ff'
const HIERARCHY_LOCK = 'organisation-hierarchy'

const NAME_POINTER = '/data/attributes/name'
const WEBSITE_POINTER = '/data/attributes/websiteReference'
const PARENT_POINTER = '/data/relationships/parentOrganisation'
const TYPE_POINTER = '/data/relationships/organisationType'

const LIST = { method: 'GET', path: LIST_ADDRESS }
const CREATE = { method: 'POST', path: LIST_ADDRESS }
const READ = { method: 'GET', path: '/v1/organisations/{organisationId}' }
const CHANGE = { method: 'PATCH', path: '/v1/organisations/{organisationId}' }

// Users who can't create or change organisations, though they can read them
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

function typeLinkage(code) {
  return { data: { type: 'organisationTypes', id: code } }
}

// A new organisation's `data`, with its type and, if given, its parent
function newOrganisation(
  attributes,
  { type = 'EXECUTIVE_AGENCY', parentId } = {}
) {
  return {
    type: 'organisations',
    attributes,
    relationships: {
      organisationType: typeLinkage(type),
      ...(parentId && { parentOrganisation: organisationLinkage(parentId) })
    }
  }
}

describe('#organisations', () => {
  let server

  beforeAll(async () => {
    vi.resetModules()
    for (const [name, value] of Object.entries(entraEnv)) {
      vi.stubEnv(name, value)
    }
    vi.stubEnv('MONGO_DATABASE', `test-${randomUUID()}`)
    vi.stubEnv('RATE_LIMIT_CHANGES_PER_MINUTE', CHANGES_PER_MINUTE_FOR_TESTS)
    await serveSigningKeys()
    const { createServer } = await import('#/server.js')
    server = await createServer()
    await server.initialize()
  })

  afterEach(async () => {
    vi.restoreAllMocks()
    await Promise.all(
      [
        collectionNames.organisations,
        collectionNames.people,
        collectionNames.dataAssets,
        'mongo-locks'
      ].map((name) => server.db.collection(name).deleteMany({}))
    )
    await server.db
      .collection(collectionNames.organisationTypes)
      .deleteMany({ systemCreatedByUserId: testUser.oid })
  })

  afterAll(async () => {
    await server.db.dropDatabase()
    await server.stop({ timeout: 0 })
    vi.unstubAllEnvs()
    globalThis.fetchMock.resetMocks()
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

  // A change to an organisation, with the If-Match its last read gave,
  // unless the test sends its own headers
  function change(organisation, members, options = {}) {
    return send({
      method: 'PATCH',
      url: addressOf(organisation.id),
      payload: {
        data: { type: 'organisations', id: organisation.id, ...members }
      },
      headers: {
        'if-match': `"${organisation.meta.systemRevisionNumber}"`
      },
      ...options
    })
  }

  // Creates an organisation, checking it was created, and gives the resource
  async function createOrganisation(name, options = {}) {
    const response = await create(newOrganisation({ name }, options))
    expect(response.statusCode, name).toBe(201)
    await expectResponseToMatchOpenApi(response, CREATE)
    return bodyOf(response).data
  }

  // Resolves once a change has found the hierarchy lock held, so a test
  // knows the change is waiting for it, rather than guessing how long that
  // takes
  async function untilWaitingForLock() {
    const lockAttempts = vi.spyOn(server.locker, 'lock')
    await vi.waitFor(
      () => {
        expect(
          lockAttempts.mock.settledResults.some(
            ({ type, value }) => type === 'fulfilled' && value === null
          )
        ).toBe(true)
      },
      { timeout: 4000, interval: 10 }
    )
  }

  async function currentOf(organisation) {
    return bodyOf(await read(organisation.id)).data
  }

  function storedOrganisation(id) {
    return server.db
      .collection(collectionNames.organisations)
      .findOne({ _id: idFromText(id) })
  }

  describe('S01 Create an Organisation', () => {
    test('Create an Organisation: saved with its name, abbreviated name and Organisation Type, at its own address', async () => {
      const response = await create(
        newOrganisation({ name: 'Example Agency', abbreviatedName: 'EA' })
      )

      expect(response.statusCode).toBe(201)
      await expectResponseToMatchOpenApi(response, CREATE)
      const { data } = bodyOf(response)
      expect(data).toEqual({
        type: 'organisations',
        id: expect.stringMatching(UUID_TEXT),
        attributes: { name: 'Example Agency', abbreviatedName: 'EA' },
        relationships: {
          parentOrganisation: { data: null },
          organisationType: typeLinkage('EXECUTIVE_AGENCY')
        },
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

    test('saves its description and website reference, with typed text trimmed', async () => {
      const response = await create(
        newOrganisation({
          name: '  Example Agency  ',
          description: '  A made-up agency\r\nwith 2 lines  ',
          websiteReference: ' https://www.example.gov.uk/example-agency '
        })
      )

      expect(response.statusCode).toBe(201)
      await expectResponseToMatchOpenApi(response, CREATE)
      expect(bodyOf(response).data.attributes).toEqual({
        name: 'Example Agency',
        description: 'A made-up agency\nwith 2 lines',
        websiteReference: 'https://www.example.gov.uk/example-agency'
      })
    })

    test('records who created it, and never returns it', async () => {
      const created = await createOrganisation('Example Agency')

      const stored = await storedOrganisation(created.id)

      expect(stored.systemCreatedByUserId).toBe(testUser.oid)
      expect(stored.systemUpdatedByUserId).toBe(testUser.oid)
      expect(JSON.stringify(created)).not.toContain(testUser.oid)
    })

    test('leaves out blank optional text', async () => {
      const response = await create(
        newOrganisation({
          name: 'Example Agency',
          abbreviatedName: '  ',
          description: '',
          websiteReference: ' '
        })
      )

      expect(response.statusCode).toBe(201)
      await expectResponseToMatchOpenApi(response, CREATE)
      expect(bodyOf(response).data.attributes).toEqual({
        name: 'Example Agency'
      })
    })

    test.each([
      ['no name', {}],
      ['a blank name', { name: '   ' }]
    ])('Name is mandatory: refuses %s with 400 REQUIRED', async (_d, attrs) => {
      const response = await create(newOrganisation(attrs))

      expect(response.statusCode).toBe(400)
      await expectResponseToMatchOpenApi(response, CREATE)
      expect(errorsOf(response)).toEqual([
        expect.objectContaining({
          code: 'REQUIRED',
          source: { pointer: NAME_POINTER }
        })
      ])
    })

    test.each(['Example Agency', 'example agency', 'EXAMPLE AGENCY'])(
      'Organisation names are unique, ignoring case: refuses %s with 409 NAME_IN_USE',
      async (name) => {
        await createOrganisation('Example Agency')

        const response = await create(newOrganisation({ name }))

        expect(response.statusCode).toBe(409)
        await expectResponseToMatchOpenApi(response, CREATE)
        expect(errorsOf(response)).toEqual([
          expect.objectContaining({
            code: 'NAME_IN_USE',
            detail: 'The name is already in use',
            source: { pointer: NAME_POINTER }
          })
        ])
        expect(bodyOf(await list()).meta.total).toBe(1)
      }
    )

    test('creates only one of 2 organisations with the same name created at once', async () => {
      const responses = await Promise.all([
        create(newOrganisation({ name: 'Example Agency' })),
        create(newOrganisation({ name: 'EXAMPLE AGENCY' }))
      ])

      expect(responses.map(({ statusCode }) => statusCode).sort()).toEqual([
        201, 409
      ])
      for (const response of responses) {
        await expectResponseToMatchOpenApi(response, CREATE)
      }
      expect(bodyOf(await list()).meta.total).toBe(1)
    })

    test('Place an Organisation under a parent', async () => {
      const department = await createOrganisation('Example Department', {
        type: 'GOVERNMENT_DEPARTMENT'
      })

      const response = await create(
        newOrganisation({ name: 'Example Agency' }, { parentId: department.id })
      )

      expect(response.statusCode).toBe(201)
      await expectResponseToMatchOpenApi(response, CREATE)
      expect(bodyOf(response).data.relationships.parentOrganisation).toEqual(
        organisationLinkage(department.id)
      )
    })

    test('creates one with no parent when the parent is null', async () => {
      const data = newOrganisation({ name: 'Example Department' })
      data.relationships.parentOrganisation = { data: null }

      const response = await create(data)

      expect(response.statusCode).toBe(201)
      await expectResponseToMatchOpenApi(response, CREATE)
      expect(bodyOf(response).data.relationships.parentOrganisation).toEqual({
        data: null
      })
    })

    test.each([
      ['an unknown internal ID', UNKNOWN_ID],
      ['a name rather than an internal ID', 'APHA'],
      ['an internal ID in capitals', UNKNOWN_ID.toUpperCase()],
      ['empty text', '']
    ])(
      'Reject a parent that does not exist: refuses %s with 404 UNKNOWN_PARENT_ORGANISATION',
      async (_description, parentId) => {
        const data = newOrganisation({ name: 'Example Agency' })
        data.relationships.parentOrganisation = organisationLinkage(parentId)

        const response = await create(data)

        expect(response.statusCode).toBe(404)
        await expectResponseToMatchOpenApi(response, CREATE)
        expect(errorsOf(response)).toEqual([
          expect.objectContaining({
            code: 'UNKNOWN_PARENT_ORGANISATION',
            detail: 'The parent Organisation does not exist',
            source: { pointer: PARENT_POINTER }
          })
        ])
        expect(bodyOf(await list()).meta.total).toBe(0)
      }
    )

    test.each([
      ['text that is not an address', 'not a web address'],
      ['a javascript: address', 'javascript:alert(1)'],
      ['an ftp address', 'ftp://files.example.gov.uk/'],
      [
        'an address with a user name and password',
        'https://user:secret@example.gov.uk'
      ],
      ['an address with a space', 'https://www.example.gov.uk/example agency'],
      ['an address with no host', 'https://']
    ])(
      'Reject a malformed website reference: refuses %s with 400 INVALID_URI',
      async (_description, websiteReference) => {
        const response = await create(
          newOrganisation({ name: 'Example Agency', websiteReference })
        )

        expect(response.statusCode).toBe(400)
        await expectResponseToMatchOpenApi(response, CREATE)
        expect(errorsOf(response)).toEqual([
          expect.objectContaining({
            code: 'INVALID_URI',
            source: { pointer: WEBSITE_POINTER }
          })
        ])
      }
    )

    test('BQ24: accepts an http website reference', async () => {
      const response = await create(
        newOrganisation({
          name: 'Example Agency',
          websiteReference: 'http://www.example.gov.uk'
        })
      )

      expect(response.statusCode).toBe(201)
      await expectResponseToMatchOpenApi(response, CREATE)
      expect(bodyOf(response).data.attributes.websiteReference).toBe(
        'http://www.example.gov.uk'
      )
    })

    test.each([
      ['a name over 200 characters', { name: 'N'.repeat(201) }, NAME_POINTER],
      [
        'an abbreviated name over 200 characters',
        { name: 'Example Agency', abbreviatedName: 'A'.repeat(201) },
        '/data/attributes/abbreviatedName'
      ],
      [
        'a description over 2,000 characters',
        { name: 'Example Agency', description: 'D'.repeat(2001) },
        '/data/attributes/description'
      ],
      [
        'a website reference over 2,048 characters',
        {
          name: 'Example Agency',
          websiteReference: `https://www.example.gov.uk/${'a'.repeat(2048)}`
        },
        WEBSITE_POINTER
      ]
    ])(
      'refuses %s with 400 TOO_LONG',
      async (_description, attributes, pointer) => {
        const response = await create(newOrganisation(attributes))

        expect(response.statusCode).toBe(400)
        await expectResponseToMatchOpenApi(response, CREATE)
        expect(errorsOf(response)).toContainEqual(
          expect.objectContaining({ code: 'TOO_LONG', source: { pointer } })
        )
      }
    )

    test('refuses a name that would show reversed with 400 INVALID_FORMAT', async () => {
      const response = await create(
        newOrganisation({ name: 'Example \u202EAgency' })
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

    test('refuses a client-generated id with 403 READ_ONLY', async () => {
      const response = await create({
        ...newOrganisation({ name: 'Example Agency' }),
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
    })

    test('refuses another type with 409 ID_MISMATCH', async () => {
      const response = await create({
        ...newOrganisation({ name: 'Example Agency' }),
        type: 'deliveryGroups'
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
          withUnknown(newOrganisation({ name: 'Example Agency' }))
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

    test('refuses a parent linkage of another type with 400 INVALID_FORMAT', async () => {
      const data = newOrganisation({ name: 'Example Agency' })
      data.relationships.parentOrganisation = {
        data: { type: 'deliveryGroups', id: UNKNOWN_ID }
      }

      const response = await create(data)

      expect(response.statusCode).toBe(400)
      await expectResponseToMatchOpenApi(response, CREATE)
      expect(errorsOf(response)).toEqual([
        expect.objectContaining({
          code: 'INVALID_FORMAT',
          source: { pointer: `${PARENT_POINTER}/data/type` }
        })
      ])
    })

    test('reports every problem in the request at once', async () => {
      const response = await create({
        type: 'organisations',
        attributes: { websiteReference: 'javascript:alert(1)' },
        relationships: {}
      })

      expect(response.statusCode).toBe(400)
      await expectResponseToMatchOpenApi(response, CREATE)
      expect(codesOf(response).sort()).toEqual([
        'INVALID_URI',
        'REQUIRED',
        'REQUIRED'
      ])
    })

    test('reports an unknown type and an unknown parent together', async () => {
      const response = await create(
        newOrganisation(
          { name: 'Example Agency' },
          { type: 'CHARITY', parentId: UNKNOWN_ID }
        )
      )

      expect(response.statusCode).toBe(404)
      await expectResponseToMatchOpenApi(response, CREATE)
      expect(codesOf(response)).toEqual([
        'UNKNOWN_CODE',
        'UNKNOWN_PARENT_ORGANISATION'
      ])
    })
  })

  describe('S02 Classify Organisation by Type', () => {
    test.each([
      'GOVERNMENT_DEPARTMENT',
      'EXECUTIVE_AGENCY',
      'ARMS_LENGTH_BODY',
      'DEVOLVED_ADMINISTRATION'
    ])('Classify an Organisation as %s', async (code) => {
      const response = await create(
        newOrganisation({ name: `Example ${code}` }, { type: code })
      )

      expect(response.statusCode).toBe(201)
      await expectResponseToMatchOpenApi(response, CREATE)
      expect(bodyOf(response).data.relationships.organisationType).toEqual(
        typeLinkage(code)
      )
    })

    test('classifies an organisation with a type an administrator added', async () => {
      const added = await send({
        method: 'POST',
        url: '/v1/organisation-types',
        payload: {
          data: {
            type: 'organisationTypes',
            attributes: {
              code: 'NON_MINISTERIAL_DEPARTMENT',
              name: 'Non-ministerial Department'
            }
          }
        }
      })
      expect(added.statusCode).toBe(201)

      const response = await create(
        newOrganisation(
          { name: 'Example Office' },
          { type: 'NON_MINISTERIAL_DEPARTMENT' }
        )
      )

      expect(response.statusCode).toBe(201)
      await expectResponseToMatchOpenApi(response, CREATE)
      expect(bodyOf(response).data.relationships.organisationType).toEqual(
        typeLinkage('NON_MINISTERIAL_DEPARTMENT')
      )
    })

    test.each([
      [
        'no organisation type',
        { parentOrganisation: { data: null } },
        TYPE_POINTER
      ],
      [
        'an organisation type with no linkage',
        { organisationType: { data: null } },
        `${TYPE_POINTER}/data`
      ],
      [
        'an organisation type with no code',
        { organisationType: { data: { type: 'organisationTypes', id: '' } } },
        `${TYPE_POINTER}/data/id`
      ]
    ])(
      'Organisation Type is mandatory: refuses %s with 400 REQUIRED',
      async (_description, relationships, pointer) => {
        const response = await create({
          type: 'organisations',
          attributes: { name: 'Example Agency' },
          relationships
        })

        expect(response.statusCode).toBe(400)
        await expectResponseToMatchOpenApi(response, CREATE)
        expect(errorsOf(response)).toEqual([
          expect.objectContaining({ code: 'REQUIRED', source: { pointer } })
        ])
      }
    )

    test('Organisation Type is mandatory: refuses a request with no relationships with 400 REQUIRED', async () => {
      const response = await create({
        type: 'organisations',
        attributes: { name: 'Example Agency' }
      })

      expect(response.statusCode).toBe(400)
      await expectResponseToMatchOpenApi(response, CREATE)
      expect(errorsOf(response)).toEqual([
        expect.objectContaining({
          code: 'REQUIRED',
          source: { pointer: '/data/relationships' }
        })
      ])
    })

    test('Reject an unknown Organisation Type with 404 UNKNOWN_CODE', async () => {
      const response = await create(
        newOrganisation({ name: 'Example Charity' }, { type: 'CHARITY' })
      )

      expect(response.statusCode).toBe(404)
      await expectResponseToMatchOpenApi(response, CREATE)
      expect(errorsOf(response)).toEqual([
        {
          status: '404',
          code: 'UNKNOWN_CODE',
          title: 'Unknown code',
          detail: '"CHARITY" is not a recognised Organisation Type',
          source: { pointer: TYPE_POINTER }
        }
      ])
    })

    test('refuses a type code in the wrong format with 400 INVALID_FORMAT, never echoing it', async () => {
      const response = await create(
        newOrganisation({ name: 'Example Charity' }, { type: '<b>charity</b>' })
      )

      expect(response.statusCode).toBe(400)
      await expectResponseToMatchOpenApi(response, CREATE)
      expect(codesOf(response)).toEqual(['INVALID_FORMAT'])
      expect(response.payload).not.toContain('charity')
    })
  })

  describe('reading organisations', () => {
    test('lists them by name, A to Z, ignoring case, with the page’s links and meta', async () => {
      for (const name of ['beta agency', 'Alpha Agency', 'Gamma Agency']) {
        await createOrganisation(name)
      }

      const response = await list()

      expect(response.statusCode).toBe(200)
      await expectResponseToMatchOpenApi(response, LIST)
      expect(response.headers['cache-control']).toBe(NO_STORE)
      const body = bodyOf(response)
      expect(body.data.map(({ attributes }) => attributes.name)).toEqual([
        'Alpha Agency',
        'beta agency',
        'Gamma Agency'
      ])
      expect(body.meta).toEqual({
        total: 3,
        page: { number: 1, size: 10, totalPages: 1 }
      })
      expect(body.links).toEqual({
        self: '/v1/organisations?page%5Bnumber%5D=1&page%5Bsize%5D=10',
        first: '/v1/organisations?page%5Bnumber%5D=1&page%5Bsize%5D=10',
        prev: null,
        next: null,
        last: '/v1/organisations?page%5Bnumber%5D=1&page%5Bsize%5D=10'
      })
    })

    test('gives each organisation as it reads one', async () => {
      const department = await createOrganisation('Example Department')
      const agency = await createOrganisation('Example Agency', {
        parentId: department.id
      })

      const response = await list()

      await expectResponseToMatchOpenApi(response, LIST)
      expect(bodyOf(response).data).toEqual([agency, department])
    })

    test('lists a page at a time', async () => {
      for (const name of ['A Agency', 'B Agency', 'C Agency']) {
        await createOrganisation(name)
      }

      const response = await list('?page[number]=2&page[size]=2')

      expect(response.statusCode).toBe(200)
      await expectResponseToMatchOpenApi(response, LIST)
      const body = bodyOf(response)
      expect(body.data.map(({ attributes }) => attributes.name)).toEqual([
        'C Agency'
      ])
      expect(body.meta.page).toEqual({ number: 2, size: 2, totalPages: 2 })
      expect(body.links.prev).toBe(
        '/v1/organisations?page%5Bnumber%5D=1&page%5Bsize%5D=2'
      )
      expect(body.links.next).toBeNull()
    })

    test('gives no organisations on a page past the last, with the total', async () => {
      await createOrganisation('Example Agency')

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
      ['page[number]', 'last'],
      ['page[size]', '101'],
      ['page[size]', '1.5'],
      ['sort', 'name'],
      ['filter[a][b]', 'x']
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
      const created = await createOrganisation('Example Agency')

      const response = await read(created.id)

      expect(response.statusCode).toBe(200)
      await expectResponseToMatchOpenApi(response, READ)
      expect(bodyOf(response)).toEqual({ data: created })
      expect(response.headers.etag).toBe('"1"')
      expect(response.headers['cache-control']).toBe(NO_STORE)
    })

    test('answers 304 with no body when it is still at the revision in If-None-Match', async () => {
      const created = await createOrganisation('Example Agency')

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
      ['a name', 'APHA']
    ])('refuses %s with 404 NOT_FOUND', async (_description, id) => {
      const response = await read(id)

      expect(response.statusCode).toBe(404)
      await expectResponseToMatchOpenApi(response, READ)
      expect(codesOf(response)).toEqual(['NOT_FOUND'])
    })

    test('refuses a query parameter when reading one with 400 INVALID_QUERY_PARAMETER', async () => {
      const created = await createOrganisation('Example Agency')

      const response = await send({
        method: 'GET',
        url: `${addressOf(created.id)}?include=parentOrganisation`,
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
      const created = await createOrganisation('Example Agency')

      const listed = await list('', { userRoles })
      const readOne = await read(created.id, { userRoles })

      expect(listed.statusCode).toBe(200)
      await expectResponseToMatchOpenApi(listed, LIST)
      expect(readOne.statusCode).toBe(200)
      await expectResponseToMatchOpenApi(readOne, READ)
    })

    test('refuses to list or read them with no token, with 401', async () => {
      const created = await createOrganisation('Example Agency')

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
        const created = await createOrganisation('Example Agency')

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

  describe('S01 Rename an Organisation and change its details', () => {
    test('Rename an Organisation: its children, people and data assets keep their links', async () => {
      const department = await createOrganisation('Example Department')
      const agency = await createOrganisation('Example Agency', {
        parentId: department.id
      })
      const person = {
        ...validDocument(collectionNames.people),
        organisationId: idFromText(department.id)
      }
      const dataAsset = {
        ...validDocument(collectionNames.dataAssets),
        organisationId: idFromText(department.id)
      }
      await server.db.collection(collectionNames.people).insertOne(person)
      await server.db
        .collection(collectionNames.dataAssets)
        .insertOne(dataAsset)

      const response = await change(department, {
        attributes: { name: 'Example Renamed Department' }
      })

      expect(response.statusCode).toBe(200)
      await expectResponseToMatchOpenApi(response, CHANGE)
      expect(response.headers.etag).toBe('"2"')
      expect(bodyOf(response).data).toEqual({
        ...department,
        attributes: { name: 'Example Renamed Department' },
        meta: {
          systemCreatedDateTime: department.meta.systemCreatedDateTime,
          systemUpdatedDateTime: expect.stringMatching(ISO_DATE_TIME),
          systemRevisionNumber: 2
        }
      })

      const child = await currentOf(agency)
      expect(child.relationships.parentOrganisation).toEqual(
        organisationLinkage(department.id)
      )
      const [linkedPerson, linkedDataAsset] = await Promise.all([
        server.db
          .collection(collectionNames.people)
          .findOne({ _id: person._id }),
        server.db
          .collection(collectionNames.dataAssets)
          .findOne({ _id: dataAsset._id })
      ])
      for (const linked of [linkedPerson, linkedDataAsset]) {
        const owner = await read(linked.organisationId.toHexString())
        expect(bodyOf(owner).data.attributes.name).toBe(
          'Example Renamed Department'
        )
      }
    })

    test.each(['Other Agency', 'other agency', 'OTHER AGENCY'])(
      'Rename to another Organisation’s name is rejected: refuses %s with 409 NAME_IN_USE',
      async (name) => {
        await createOrganisation('Other Agency')
        const agency = await createOrganisation('Example Agency')

        const response = await change(agency, { attributes: { name } })

        expect(response.statusCode).toBe(409)
        await expectResponseToMatchOpenApi(response, CHANGE)
        expect(errorsOf(response)).toEqual([
          expect.objectContaining({
            code: 'NAME_IN_USE',
            source: { pointer: NAME_POINTER }
          })
        ])
        expect(await currentOf(agency)).toEqual(agency)
      }
    )

    test('saves only one of 2 renames to the same name at once, refusing the other with 409 NAME_IN_USE', async () => {
      const first = await createOrganisation('First Agency')
      const second = await createOrganisation('Second Agency')

      const responses = await Promise.all([
        change(first, { attributes: { name: 'Same Name Agency' } }),
        change(second, { attributes: { name: 'SAME NAME AGENCY' } })
      ])

      expect(responses.map(({ statusCode }) => statusCode).sort()).toEqual([
        200, 409
      ])
      for (const response of responses) {
        await expectResponseToMatchOpenApi(response, CHANGE)
      }
      const refused = responses.find(({ statusCode }) => statusCode === 409)
      expect(codesOf(refused)).toEqual(['NAME_IN_USE'])
      const names = bodyOf(await list()).data.map(
        ({ attributes }) => attributes.name
      )
      expect(
        names.filter((name) => name.toLowerCase() === 'same name agency')
      ).toHaveLength(1)
    })

    test('refuses a rename with 409 NAME_IN_USE when another save took the name after the check, and saves nothing', async () => {
      await createOrganisation('Other Agency')
      const agency = await createOrganisation('Example Agency')
      // As if another save took the name between the check and the write:
      // the name check finds nothing, so only the unique index refuses it
      const collection = server.db.collection(collectionNames.organisations)
      const { countDocuments } = Object.getPrototypeOf(collection)
      vi.spyOn(
        Object.getPrototypeOf(collection),
        'countDocuments'
      ).mockImplementation(function (filter, options) {
        return this.collectionName === collectionNames.organisations &&
          filter?.name !== undefined
          ? Promise.resolve(0)
          : countDocuments.call(this, filter, options)
      })

      const response = await change(agency, {
        attributes: { name: 'OTHER AGENCY' }
      })

      expect(response.statusCode).toBe(409)
      await expectResponseToMatchOpenApi(response, CHANGE)
      expect(errorsOf(response)).toEqual([
        expect.objectContaining({
          code: 'NAME_IN_USE',
          source: { pointer: NAME_POINTER }
        })
      ])
      vi.restoreAllMocks()
      expect(await currentOf(agency)).toEqual(agency)
    })

    test('renames an organisation to its own name in another case', async () => {
      const agency = await createOrganisation('Example agency')

      const response = await change(agency, {
        attributes: { name: 'Example Agency' }
      })

      expect(response.statusCode).toBe(200)
      await expectResponseToMatchOpenApi(response, CHANGE)
      expect(bodyOf(response).data.attributes.name).toBe('Example Agency')
    })

    test('changes its details, records who changed it, and removes optional ones sent as null', async () => {
      const created = await create(
        newOrganisation({
          name: 'Example Agency',
          abbreviatedName: 'EA',
          description: 'A made-up agency'
        })
      )
      const agency = bodyOf(created).data

      const response = await change(agency, {
        attributes: {
          abbreviatedName: null,
          description: 'A made-up animal agency',
          websiteReference: 'https://www.example.gov.uk/agency'
        }
      })

      expect(response.statusCode).toBe(200)
      await expectResponseToMatchOpenApi(response, CHANGE)
      expect(bodyOf(response).data.attributes).toEqual({
        name: 'Example Agency',
        description: 'A made-up animal agency',
        websiteReference: 'https://www.example.gov.uk/agency'
      })
      const stored = await storedOrganisation(agency.id)
      expect(stored).not.toHaveProperty('abbreviatedName')
      expect(stored.systemUpdatedByUserId).toBe(testUser.oid)
    })

    test('changes its Organisation Type (S02)', async () => {
      const agency = await createOrganisation('Example Agency')

      const response = await change(agency, {
        relationships: { organisationType: typeLinkage('ARMS_LENGTH_BODY') }
      })

      expect(response.statusCode).toBe(200)
      await expectResponseToMatchOpenApi(response, CHANGE)
      expect(bodyOf(response).data.relationships.organisationType).toEqual(
        typeLinkage('ARMS_LENGTH_BODY')
      )
    })

    test('Reject an unknown Organisation Type on a change with 404 UNKNOWN_CODE', async () => {
      const agency = await createOrganisation('Example Agency')

      const response = await change(agency, {
        relationships: { organisationType: typeLinkage('CHARITY') }
      })

      expect(response.statusCode).toBe(404)
      await expectResponseToMatchOpenApi(response, CHANGE)
      expect(errorsOf(response)).toEqual([
        expect.objectContaining({
          code: 'UNKNOWN_CODE',
          detail: '"CHARITY" is not a recognised Organisation Type'
        })
      ])
    })

    test('keeps the revision when the change sends the values it already has', async () => {
      const agency = await createOrganisation('Example Agency')

      const response = await change(agency, {
        attributes: { name: 'Example Agency', description: null },
        relationships: {
          organisationType: typeLinkage('EXECUTIVE_AGENCY'),
          parentOrganisation: { data: null }
        }
      })

      expect(response.statusCode).toBe(200)
      await expectResponseToMatchOpenApi(response, CHANGE)
      expect(response.headers.etag).toBe('"1"')
      expect(bodyOf(response).data).toEqual(agency)
    })

    test('leaves blank optional text as it was: it counts as not sent', async () => {
      const created = await create(
        newOrganisation({ name: 'Example Agency', description: 'Kept' })
      )
      const agency = bodyOf(created).data

      const response = await change(agency, {
        attributes: { description: '  ' }
      })

      expect(response.statusCode).toBe(200)
      await expectResponseToMatchOpenApi(response, CHANGE)
      expect(bodyOf(response).data.attributes.description).toBe('Kept')
    })

    test.each([
      ['a null name', { attributes: { name: null } }, NAME_POINTER],
      ['a blank name', { attributes: { name: '  ' } }, NAME_POINTER],
      [
        'a null organisation type',
        { relationships: { organisationType: { data: null } } },
        `${TYPE_POINTER}/data`
      ]
    ])(
      'refuses %s with 400 REQUIRED, because it cannot be removed',
      async (_description, members, pointer) => {
        const agency = await createOrganisation('Example Agency')

        const response = await change(agency, members)

        expect(response.statusCode).toBe(400)
        await expectResponseToMatchOpenApi(response, CHANGE)
        expect(errorsOf(response)).toEqual([
          expect.objectContaining({ code: 'REQUIRED', source: { pointer } })
        ])
      }
    )

    test.each([
      ['a javascript: address', 'javascript:alert(1)'],
      ['a mailto: address', 'mailto:someone@example.gov.uk'],
      ['text that is not an address', 'www.example.gov.uk']
    ])(
      'Reject a malformed website reference on a change: refuses %s with 400 INVALID_URI',
      async (_description, websiteReference) => {
        const agency = await createOrganisation('Example Agency')

        const response = await change(agency, {
          attributes: { websiteReference }
        })

        expect(response.statusCode).toBe(400)
        await expectResponseToMatchOpenApi(response, CHANGE)
        expect(errorsOf(response)).toEqual([
          expect.objectContaining({
            code: 'INVALID_URI',
            source: { pointer: WEBSITE_POINTER }
          })
        ])
      }
    )

    test('refuses an unknown member with 400 UNKNOWN_MEMBER', async () => {
      const agency = await createOrganisation('Example Agency')

      const response = await change(agency, {
        attributes: { systemRevisionNumber: 9 }
      })

      expect(response.statusCode).toBe(400)
      await expectResponseToMatchOpenApi(response, CHANGE)
      expect(codesOf(response)).toEqual(['UNKNOWN_MEMBER'])
    })

    test('refuses a change with no id with 400 REQUIRED', async () => {
      const agency = await createOrganisation('Example Agency')

      const response = await send({
        method: 'PATCH',
        url: addressOf(agency.id),
        payload: { data: { type: 'organisations' } },
        headers: { 'if-match': '"1"' }
      })

      expect(response.statusCode).toBe(400)
      await expectResponseToMatchOpenApi(response, CHANGE)
      expect(errorsOf(response)).toEqual([
        expect.objectContaining({
          code: 'REQUIRED',
          source: { pointer: '/data/id' }
        })
      ])
    })

    test.each([
      ['an id', { id: UNKNOWN_ID }, '/data/id'],
      ['a type', { type: 'deliveryGroups' }, '/data/type']
    ])(
      'refuses %s that is not the address’s with 409 ID_MISMATCH',
      async (_description, member, pointer) => {
        const agency = await createOrganisation('Example Agency')

        const response = await send({
          method: 'PATCH',
          url: addressOf(agency.id),
          payload: {
            data: {
              type: 'organisations',
              id: agency.id,
              attributes: { name: 'Example Animal Agency' },
              ...member
            }
          },
          headers: { 'if-match': '"1"' }
        })

        expect(response.statusCode).toBe(409)
        await expectResponseToMatchOpenApi(response, CHANGE)
        expect(errorsOf(response)).toEqual([
          expect.objectContaining({ code: 'ID_MISMATCH', source: { pointer } })
        ])
        expect(await currentOf(agency)).toEqual(agency)
      }
    )

    test.each([
      ['an unknown internal ID', UNKNOWN_ID],
      ['a name', 'APHA']
    ])('refuses to change %s with 404 NOT_FOUND', async (_description, id) => {
      const response = await send({
        method: 'PATCH',
        url: addressOf(id),
        payload: { data: { type: 'organisations', id } },
        headers: { 'if-match': '"1"' }
      })

      expect(response.statusCode).toBe(404)
      await expectResponseToMatchOpenApi(response, CHANGE)
      expect(codesOf(response)).toEqual(['NOT_FOUND'])
    })
  })

  describe('S01 Place an Organisation under a parent, without a circular hierarchy', () => {
    test('Place an Organisation under a parent, and take it out again', async () => {
      const department = await createOrganisation('Example Department')
      const agency = await createOrganisation('Example Agency')

      const placed = await change(agency, {
        relationships: {
          parentOrganisation: organisationLinkage(department.id)
        }
      })

      expect(placed.statusCode).toBe(200)
      await expectResponseToMatchOpenApi(placed, CHANGE)
      const underParent = bodyOf(placed).data
      expect(underParent.relationships.parentOrganisation).toEqual(
        organisationLinkage(department.id)
      )

      const removed = await change(underParent, {
        relationships: { parentOrganisation: { data: null } }
      })

      expect(removed.statusCode).toBe(200)
      expect(bodyOf(removed).data.relationships.parentOrganisation).toEqual({
        data: null
      })
      expect(await storedOrganisation(agency.id)).not.toHaveProperty(
        'parentOrganisationId'
      )
    })

    test.each([
      ['an unknown internal ID', UNKNOWN_ID],
      ['a name rather than an internal ID', 'APHA']
    ])(
      'Reject a parent that does not exist: refuses %s on a change with 404 UNKNOWN_PARENT_ORGANISATION',
      async (_description, parentId) => {
        const agency = await createOrganisation('Example Agency')

        const response = await change(agency, {
          relationships: { parentOrganisation: organisationLinkage(parentId) }
        })

        expect(response.statusCode).toBe(404)
        await expectResponseToMatchOpenApi(response, CHANGE)
        expect(errorsOf(response)).toEqual([
          expect.objectContaining({
            code: 'UNKNOWN_PARENT_ORGANISATION',
            source: { pointer: PARENT_POINTER }
          })
        ])
      }
    )

    test('Reject a circular hierarchy: an organisation can’t be its own parent', async () => {
      const agency = await createOrganisation('Example Agency')

      const response = await change(agency, {
        relationships: { parentOrganisation: organisationLinkage(agency.id) }
      })

      expect(response.statusCode).toBe(422)
      await expectResponseToMatchOpenApi(response, CHANGE)
      expect(errorsOf(response)).toEqual([
        {
          status: '422',
          code: 'CIRCULAR_HIERARCHY',
          title: 'Circular hierarchy',
          detail: 'An Organisation cannot be its own ancestor',
          source: { pointer: PARENT_POINTER }
        }
      ])
      expect(await currentOf(agency)).toEqual(agency)
    })

    test('Reject a circular hierarchy: an organisation can’t be placed under its own descendant', async () => {
      const department = await createOrganisation('Example Department')
      const agency = await createOrganisation('Example Agency', {
        parentId: department.id
      })
      const directorate = await createOrganisation('Example Directorate', {
        parentId: agency.id
      })

      const response = await change(department, {
        relationships: {
          parentOrganisation: organisationLinkage(directorate.id)
        }
      })

      expect(response.statusCode).toBe(422)
      await expectResponseToMatchOpenApi(response, CHANGE)
      expect(codesOf(response)).toEqual(['CIRCULAR_HIERARCHY'])
      expect(await currentOf(department)).toEqual(department)
    })

    test('reports a name in use before a circular hierarchy, as the rules order them', async () => {
      await createOrganisation('Other Agency')
      const agency = await createOrganisation('Example Agency')

      const response = await change(agency, {
        attributes: { name: 'Other Agency' },
        relationships: { parentOrganisation: organisationLinkage(agency.id) }
      })

      expect(response.statusCode).toBe(409)
      await expectResponseToMatchOpenApi(response, CHANGE)
      expect(codesOf(response)).toEqual(['NAME_IN_USE'])
    })

    test('2 parent changes at once can’t make a cycle: one is saved and the other refused', async () => {
      const first = await createOrganisation('First Agency')
      const second = await createOrganisation('Second Agency')

      const responses = await Promise.all([
        change(first, {
          relationships: { parentOrganisation: organisationLinkage(second.id) }
        }),
        change(second, {
          relationships: { parentOrganisation: organisationLinkage(first.id) }
        })
      ])

      expect(responses.map(({ statusCode }) => statusCode).sort()).toEqual([
        200, 422
      ])
      for (const response of responses) {
        await expectResponseToMatchOpenApi(response, CHANGE)
      }
      const parents = await Promise.all(
        [first, second].map(async (organisation) =>
          Boolean(
            (await currentOf(organisation)).relationships.parentOrganisation
              .data
          )
        )
      )
      expect(parents.filter(Boolean)).toHaveLength(1)
    })

    test('waits while another change of parent holds the hierarchy lock', async () => {
      const department = await createOrganisation('Example Department')
      const agency = await createOrganisation('Example Agency')
      const lock = await server.locker.lock(HIERARCHY_LOCK)
      const waiting = untilWaitingForLock()
      let finished = false

      const changing = change(agency, {
        relationships: {
          parentOrganisation: organisationLinkage(department.id)
        }
      }).then((response) => {
        finished = true
        return response
      })
      await waiting
      // A little longer, to show it keeps waiting rather than giving up
      await wait(100)
      const finishedWhileLocked = finished
      await lock.free()
      const response = await changing

      expect(finishedWhileLocked).toBe(false)
      expect(response.statusCode).toBe(200)
      await expectResponseToMatchOpenApi(response, CHANGE)
      expect(await server.db.collection('mongo-locks').countDocuments()).toBe(0)
    })

    test('refuses a change of parent with 412 REVISION_MISMATCH when someone else saved while it waited for the lock', async () => {
      const department = await createOrganisation('Example Department')
      const agency = await createOrganisation('Example Agency')
      const lock = await server.locker.lock(HIERARCHY_LOCK)
      const waiting = untilWaitingForLock()

      const placing = change(agency, {
        relationships: {
          parentOrganisation: organisationLinkage(department.id)
        }
      })
      await waiting
      const renamed = await change(agency, {
        attributes: { name: 'Example Animal Agency' }
      })
      await lock.free()
      const placed = await placing

      expect(renamed.statusCode).toBe(200)
      await expectResponseToMatchOpenApi(renamed, CHANGE)
      expect(placed.statusCode).toBe(412)
      await expectResponseToMatchOpenApi(placed, CHANGE)
      expect(codesOf(placed)).toEqual(['REVISION_MISMATCH'])
      expect(
        (await currentOf(agency)).relationships.parentOrganisation
      ).toEqual({ data: null })
    })

    test('refuses a change of parent with 404 NOT_FOUND when the organisation is gone by the time it saves', async () => {
      const department = await createOrganisation('Example Department')
      const agency = await createOrganisation('Example Agency')
      const lock = await server.locker.lock(HIERARCHY_LOCK)
      const waiting = untilWaitingForLock()

      const placing = change(agency, {
        relationships: {
          parentOrganisation: organisationLinkage(department.id)
        }
      })
      await waiting
      await server.db
        .collection(collectionNames.organisations)
        .deleteOne({ _id: idFromText(agency.id) })
      await lock.free()
      const placed = await placing

      expect(placed.statusCode).toBe(404)
      await expectResponseToMatchOpenApi(placed, CHANGE)
      expect(codesOf(placed)).toEqual(['NOT_FOUND'])
    })

    test('renames without waiting for the hierarchy lock, which only a change of parent needs', async () => {
      const agency = await createOrganisation('Example Agency')
      const lock = await server.locker.lock(HIERARCHY_LOCK)

      try {
        const response = await change(agency, {
          attributes: { name: 'Example Animal Agency' }
        })

        expect(response.statusCode).toBe(200)
        await expectResponseToMatchOpenApi(response, CHANGE)
      } finally {
        await lock.free()
      }
    })
  })

  describe('safe concurrent editing (ETag and If-Match)', () => {
    test('checks a change against the primary’s copy, so a secondary that is behind cannot give an old revision', async () => {
      const agency = await createOrganisation('Example Agency')
      const findOne = vi.spyOn(
        Object.getPrototypeOf(
          server.db.collection(collectionNames.organisations)
        ),
        'findOne'
      )

      const response = await change(agency, {
        attributes: { name: 'Example Animal Agency' }
      })

      expect(response.statusCode).toBe(200)
      await expectResponseToMatchOpenApi(response, CHANGE)
      expect(findOne).toHaveBeenCalledWith(
        { _id: idFromText(agency.id) },
        expect.objectContaining({ readPreference: ReadPreference.PRIMARY })
      )
    })
    test('refuses a change without If-Match with 428 REVISION_REQUIRED', async () => {
      const agency = await createOrganisation('Example Agency')

      const response = await change(
        agency,
        { attributes: { name: 'Example Animal Agency' } },
        { headers: {} }
      )

      expect(response.statusCode).toBe(428)
      await expectResponseToMatchOpenApi(response, CHANGE)
      expect(codesOf(response)).toEqual(['REVISION_REQUIRED'])
      expect(await currentOf(agency)).toEqual(agency)
    })

    test('refuses a change someone else saved first with 412 REVISION_MISMATCH, and saves nothing', async () => {
      const agency = await createOrganisation('Example Agency')
      const first = await change(agency, {
        attributes: { name: 'First change' }
      })
      expect(first.statusCode).toBe(200)

      const second = await change(agency, {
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
      expect((await currentOf(agency)).attributes.name).toBe('First change')
    })

    test.each([
      ['a wildcard', '*'],
      ['a weak tag', 'W/"1"'],
      ['a list of tags', '"1", "2"'],
      ['a revision without quotes', '1']
    ])(
      'refuses If-Match holding %s with 412 REVISION_MISMATCH',
      async (_description, ifMatch) => {
        const agency = await createOrganisation('Example Agency')

        const response = await change(
          agency,
          { attributes: { name: 'Example Animal Agency' } },
          { headers: { 'if-match': ifMatch } }
        )

        expect(response.statusCode).toBe(412)
        await expectResponseToMatchOpenApi(response, CHANGE)
        expect(codesOf(response)).toEqual(['REVISION_MISMATCH'])
      }
    )

    test('gives each change’s new revision as its ETag, for the next change', async () => {
      const agency = await createOrganisation('Example Agency')

      const first = await change(agency, { attributes: { name: 'First' } })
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

  describe('who can create and change organisations', () => {
    test('refuses to create or change one with no token, with 401', async () => {
      const agency = await createOrganisation('Example Agency')

      const created = await create(newOrganisation({ name: 'New Agency' }), {
        userRoles: null
      })
      const changed = await change(
        agency,
        { attributes: { name: 'Renamed Agency' } },
        { userRoles: null }
      )

      expect(created.statusCode).toBe(401)
      await expectResponseToMatchOpenApi(created, CREATE)
      expect(changed.statusCode).toBe(401)
      await expectResponseToMatchOpenApi(changed, CHANGE)
      expect(await currentOf(agency)).toEqual(agency)
    })

    test.each([...NO_CATALOGUE_ROLE, ...NOT_ADMINISTRATORS])(
      'refuses to let %s create or change one, with 403 FORBIDDEN',
      async (_user, userRoles) => {
        const agency = await createOrganisation('Example Agency')

        const created = await create(newOrganisation({ name: 'New Agency' }), {
          userRoles
        })
        const changed = await change(
          agency,
          { attributes: { name: 'Renamed Agency' } },
          { userRoles }
        )

        expect(created.statusCode).toBe(403)
        await expectResponseToMatchOpenApi(created, CREATE)
        expect(codesOf(created)).toEqual(['FORBIDDEN'])
        expect(changed.statusCode).toBe(403)
        await expectResponseToMatchOpenApi(changed, CHANGE)
        expect(codesOf(changed)).toEqual(['FORBIDDEN'])
        expect(bodyOf(await list()).meta.total).toBe(1)
        expect(await currentOf(agency)).toEqual(agency)
      }
    )

    test('lets a catalogue administrator who is also a data steward create and change one', async () => {
      const userRoles = [roles.dataSteward, roles.administrator]

      const created = await create(
        newOrganisation({ name: 'Example Agency' }),
        {
          userRoles
        }
      )
      const changed = await change(
        bodyOf(created).data,
        { attributes: { name: 'Example Animal Agency' } },
        { userRoles }
      )

      expect(created.statusCode).toBe(201)
      await expectResponseToMatchOpenApi(created, CREATE)
      expect(changed.statusCode).toBe(200)
      await expectResponseToMatchOpenApi(changed, CHANGE)
    })

    test('has no way to delete an organisation', async () => {
      const agency = await createOrganisation('Example Agency')

      const response = await send({
        method: 'DELETE',
        url: addressOf(agency.id)
      })

      // DELETE isn't in the OpenAPI document, so its 404 is the shared one
      expect(response.statusCode).toBe(404)
      await expectErrorToMatchOpenApi(response, 'NotFound')
      expect(await currentOf(agency)).toEqual(agency)
    })
  })
})

describe('#organisations rate limit', () => {
  let server

  beforeAll(async () => {
    vi.resetModules()
    for (const [name, value] of Object.entries(entraEnv)) {
      vi.stubEnv(name, value)
    }
    vi.stubEnv('MONGO_DATABASE', `test-${randomUUID()}`)
    vi.stubEnv('RATE_LIMIT_CHANGES_PER_MINUTE', '1')
    await serveSigningKeys()
    const { createServer } = await import('#/server.js')
    server = await createServer()
    await server.initialize()
  })

  afterAll(async () => {
    await server.db.dropDatabase()
    await server.stop({ timeout: 0 })
    vi.unstubAllEnvs()
    globalThis.fetchMock.resetMocks()
  })

  test('counts creating and changing an organisation as changes, refusing one over the limit with 429', async () => {
    const headers = {
      'content-type': JSON_API,
      ...(await bearerHeaders([roles.administrator]))
    }
    const created = await server.inject({
      method: 'POST',
      url: LIST_ADDRESS,
      headers,
      payload: JSON.stringify({
        data: newOrganisation({ name: 'Example Agency' })
      })
    })
    const { id } = bodyOf(created).data

    const changed = await server.inject({
      method: 'PATCH',
      url: addressOf(id),
      headers: { ...headers, 'if-match': '"1"' },
      payload: JSON.stringify({
        data: { type: 'organisations', id, attributes: { name: 'Renamed' } }
      })
    })

    expect(created.statusCode).toBe(201)
    expect(changed.statusCode).toBe(429)
    await expectResponseToMatchOpenApi(changed, CHANGE)
    expect(changed.headers['retry-after']).toMatch(/^\d+$/)
  })
})

describe('#organisations logs', () => {
  let server
  let lines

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

  beforeAll(async () => {
    vi.resetModules()
    for (const [name, value] of Object.entries({
      ...entraEnv,
      MONGO_DATABASE: `test-${randomUUID()}`,
      LOG_ENABLED: 'true',
      LOG_FORMAT: 'ecs',
      LOG_LEVEL: 'info'
    })) {
      vi.stubEnv(name, value)
    }
    await serveSigningKeys()
    const { createServer } = await import('#/server.js')
    server = await createServer()
    await server.initialize()
  })

  beforeEach(() => {
    lines = captureLogLines()
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  afterAll(async () => {
    await server.db.dropDatabase()
    await server.stop({ timeout: 0 })
    vi.unstubAllEnvs()
    globalThis.fetchMock.resetMocks()
  })

  async function administratorHeaders() {
    return {
      'content-type': JSON_API,
      ...(await bearerHeaders([roles.administrator]))
    }
  }

  async function createAgency(name) {
    const created = await server.inject({
      method: 'POST',
      url: LIST_ADDRESS,
      headers: await administratorHeaders(),
      payload: JSON.stringify({
        data: newOrganisation({
          name,
          description: 'Private looking description'
        })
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
        data: { type: 'organisations', id, attributes: { name } }
      })
    })
  }

  test('logs one line when an organisation is created: its ID, never its name, description or who created it', async () => {
    const agency = await createAgency('Private Looking Agency')
    expect(agency.attributes.name).toBe('Private Looking Agency')

    const created = logLines('Organisation created')
    expect(created).toEqual([
      expect.objectContaining({
        'log.level': 'info',
        event: {
          category: ['database'],
          type: ['change'],
          action: 'organisation-created',
          outcome: 'success'
        },
        organisation: { id: agency.id }
      })
    ])
    // BQ25 allows a user's Entra Object ID in security events only: who
    // created it is in the record, and in the audit event
    expect(created[0]).not.toHaveProperty('user')
    expect(lines.join('\n')).not.toMatch(/Private Looking|Private looking/)
  })

  test('sends one audit event when an organisation is created or changed: its ID, who did it and the role they acted in, never its name', async () => {
    const agency = await createAgency('Private Looking Audited Agency')
    await rename(agency.id, '"1"', 'Private Looking Audited Name')

    for (const action of ['organisation-created', 'organisation-changed']) {
      expect(auditEventsFor(action)).toEqual([
        expect.objectContaining({
          event: expect.objectContaining({ action, outcome: 'success' }),
          user: { id: testUser.oid, roles: ['CATALOGUE_ADMINISTRATOR'] },
          organisation: { id: agency.id }
        })
      ])
    }
    expect(lines.join('\n')).not.toMatch(/Private Looking/)
  })

  test('logs one line when an organisation is changed: its ID, never its new name', async () => {
    const agency = await createAgency('Example Agency')

    const response = await rename(agency.id, '"1"', 'Private Looking Name')

    expect(response.statusCode).toBe(200)
    await expectResponseToMatchOpenApi(response, CHANGE)
    const changed = logLines('Organisation changed')
    expect(changed).toEqual([
      expect.objectContaining({
        'log.level': 'info',
        event: {
          category: ['database'],
          type: ['change'],
          action: 'organisation-changed',
          outcome: 'success'
        },
        organisation: { id: agency.id }
      })
    ])
    expect(changed[0]).not.toHaveProperty('user')
    expect(lines.join('\n')).not.toMatch(/Private Looking Name/)
  })

  // The change waits about 5 seconds for the lock before it gives up
  test('answers 500 when the hierarchy lock stays held, saves nothing, and logs which failure it was', async () => {
    const department = await createAgency('Lock Example Department')
    const agency = await createAgency('Lock Example Agency')
    const lock = await server.locker.lock(HIERARCHY_LOCK)

    try {
      const response = await server.inject({
        method: 'PATCH',
        url: addressOf(agency.id),
        headers: { ...(await administratorHeaders()), 'if-match': '"1"' },
        payload: JSON.stringify({
          data: {
            type: 'organisations',
            id: agency.id,
            relationships: {
              parentOrganisation: organisationLinkage(department.id)
            }
          }
        })
      })

      expect(response.statusCode).toBe(500)
      await expectResponseToMatchOpenApi(response, CHANGE)
      expect(errorsOf(response).map(({ code }) => code)).toEqual(['UNEXPECTED'])
      expect(logLines('Unexpected error')).toEqual([
        expect.objectContaining({
          'log.level': 'error',
          error: expect.objectContaining({
            type: 'LockUnavailableError',
            code: 'ERR_LOCK_UNAVAILABLE'
          })
        })
      ])
      expect(logLines('Organisation changed')).toEqual([])
      const stored = await server.db
        .collection(collectionNames.organisations)
        .findOne({ _id: idFromText(agency.id) })
      expect(stored).not.toHaveProperty('parentOrganisationId')
      expect(stored.systemRevisionNumber).toBe(1)
    } finally {
      await lock.free()
    }
  }, 15_000)

  test('answers 500 when the hierarchy is too large to check, saves nothing, and logs which failure it was', async () => {
    const department = await createAgency('Large Example Department')
    const agency = await createAgency('Large Example Agency')
    const savedAt = new Date()
    const filler = Array.from(
      { length: MAX_ORGANISATIONS_IN_HIERARCHY },
      (_value, index) => ({
        _id: newId(),
        name: `Filler organisation ${index}`,
        organisationTypeCode: 'EXECUTIVE_AGENCY',
        systemCreatedDateTime: savedAt,
        systemCreatedByUserId: testUser.oid,
        systemUpdatedDateTime: savedAt,
        systemUpdatedByUserId: testUser.oid,
        systemRevisionNumber: 1
      })
    )
    const organisations = server.db.collection(collectionNames.organisations)
    await organisations.insertMany(filler)

    try {
      const response = await server.inject({
        method: 'PATCH',
        url: addressOf(agency.id),
        headers: { ...(await administratorHeaders()), 'if-match': '"1"' },
        payload: JSON.stringify({
          data: {
            type: 'organisations',
            id: agency.id,
            relationships: {
              parentOrganisation: organisationLinkage(department.id)
            }
          }
        })
      })

      expect(response.statusCode).toBe(500)
      await expectResponseToMatchOpenApi(response, CHANGE)
      expect(logLines('Unexpected error')).toEqual([
        expect.objectContaining({
          error: expect.objectContaining({
            type: 'HierarchyTooLargeError',
            code: 'ERR_HIERARCHY_TOO_LARGE'
          })
        })
      ])
      expect(logLines('Organisation changed')).toEqual([])
      const stored = await organisations.findOne({
        _id: idFromText(agency.id)
      })
      expect(stored).not.toHaveProperty('parentOrganisationId')
      expect(stored.systemRevisionNumber).toBe(1)
      expect(await server.db.collection('mongo-locks').countDocuments()).toBe(0)
    } finally {
      await organisations.deleteMany({
        _id: { $in: filler.map(({ _id }) => _id) }
      })
    }
  }, 15_000)

  test('logs a change against an old revision as a security event, with the user’s ID', async () => {
    const agency = await createAgency('Other Example Agency')

    const response = await rename(agency.id, '"7"', 'Renamed Agency')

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
    expect(logLines('Organisation changed')).toEqual([])
  })
})
