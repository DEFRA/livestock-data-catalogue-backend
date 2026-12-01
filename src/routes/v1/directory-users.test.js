import { randomUUID } from 'node:crypto'

import { audit } from '@defra/cdp-auditing'

import { roles } from '#/common/constants/roles.js'
import {
  bearerHeaders,
  entraEnv,
  signAccessToken,
  testUser
} from '#test/helpers/access-tokens.js'
import {
  never,
  serveEntraAndGraph
} from '#test/helpers/microsoft-graph-stub.js'
import { expectResponseToMatchOpenApi } from '#test/helpers/openapi.js'

vi.mock('@defra/hapi-auth-oidc', () => ({
  WebIdentityTokenProvider: vi.fn(function () {
    return {
      stsClient: { config: { credentials: vi.fn() }, send: vi.fn() },
      getCredentials: vi.fn().mockResolvedValue('web.identity.token')
    }
  })
}))
vi.mock('@defra/cdp-auditing', () => ({ audit: vi.fn() }))

const JSON_API = 'application/vnd.api+json'
const ADDRESS = '/v1/directory-users/searches'
const SEARCH = { method: 'POST', path: ADDRESS }
const MAX_USERS = 25

function bodyOf(response) {
  return JSON.parse(response.payload)
}

function codesOf(response) {
  return bodyOf(response).errors.map(({ code }) => code)
}

function directorySearch(searchText, type = 'directoryUserSearches') {
  return { data: { type, attributes: { searchText } } }
}

describe('#directory users search', () => {
  let server
  let stub
  const logs = []

  beforeAll(async () => {
    vi.resetModules()
    for (const [name, value] of Object.entries({
      ...entraEnv,
      MONGO_DATABASE: `test-${randomUUID()}`,
      RATE_LIMIT_SEARCHES_PER_MINUTE: '10000',
      MICROSOFT_GRAPH_TIMEOUT_MILLISECONDS: '50',
      ENTRA_TOKEN_TIMEOUT_MILLISECONDS: '50'
    })) {
      vi.stubEnv(name, value)
    }
    stub = await serveEntraAndGraph()
    const { createServer } = await import('#/server.js')
    server = await createServer()
    server.ext('onRequest', (request, h) => {
      for (const level of ['info', 'warn', 'error']) {
        vi.spyOn(request.logger, level).mockImplementation((...args) => {
          logs.push({ level, args })
        })
      }
      return h.continue
    })
    await server.initialize()
  })

  beforeEach(() => {
    stub.reset()
    logs.length = 0
    audit.mockClear()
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

  // A user other than the test user has no Graph token kept for them yet
  async function headersFor(userRoles, oid) {
    if (!oid) {
      return userRoles && bearerHeaders(userRoles)
    }
    const token = await signAccessToken({ claims: { oid, roles: userRoles } })
    return { authorization: `Bearer ${token}` }
  }

  async function search(
    searchText,
    { userRoles = [roles.administrator], type, oid } = {}
  ) {
    return server.inject({
      method: 'POST',
      url: ADDRESS,
      headers: {
        accept: JSON_API,
        'content-type': JSON_API,
        ...(await headersFor(userRoles, oid))
      },
      payload: JSON.stringify(directorySearch(searchText, type))
    })
  }

  test('finds users in Entra ID by name, to register, with their Object ID, name and email address only', async () => {
    const ownerId = randomUUID()
    const contractorId = randomUUID()
    stub.addUser(ownerId, 'Example Owner', 'example.owner@example.gov.uk')
    stub.addUser(contractorId, 'Example Contractor')
    stub.addUser(randomUUID(), 'Another Person', 'another@example.gov.uk')

    const response = await search('  Example  ')

    expect(response.statusCode).toBe(200)
    await expectResponseToMatchOpenApi(response, SEARCH)
    expect(bodyOf(response)).toEqual({
      data: [
        {
          type: 'directoryUsers',
          id: ownerId,
          attributes: {
            name: 'Example Owner',
            emailAddressReference: 'example.owner@example.gov.uk'
          }
        },
        {
          type: 'directoryUsers',
          id: contractorId,
          attributes: { name: 'Example Contractor' }
        }
      ],
      meta: { total: 2 }
    })
    expect(response.headers['cache-control']).toBe('no-store')
    const [graphCall] = stub.graphCalls
    const url = new URL(graphCall.url)
    expect(url.searchParams.get('$search')).toBe('"displayName:Example"')
    expect(url.searchParams.get('$select')).toBe('id,displayName,mail')
    expect(url.searchParams.get('$top')).toBe('25')
    expect(graphCall.consistencyLevel).toBe('eventual')
  })

  test('records who received the users’ details, and which Object IDs, never the details, and logs no names', async () => {
    const ownerId = randomUUID()
    stub.addUser(ownerId, 'Example Owner', 'example.owner@example.gov.uk')

    await search('Example Owner')

    expect(audit).toHaveBeenCalledWith(
      {
        event: {
          category: ['web'],
          type: ['access'],
          action: 'directory-searched',
          outcome: 'success'
        },
        user: { id: testUser.oid },
        directoryUsers: { ids: [ownerId] }
      },
      'Personal data provided'
    )
    const recorded = JSON.stringify({ logs, audit: audit.mock.calls })
    expect(recorded).not.toContain('Example Owner')
    expect(recorded).not.toContain('example.owner@example.gov.uk')
  })

  test('gives at most 25 users', async () => {
    for (let index = 0; index < 30; index += 1) {
      stub.addUser(randomUUID(), `Example Person ${index}`)
    }

    const response = await search('Example')

    expect(response.statusCode).toBe(200)
    await expectResponseToMatchOpenApi(response, SEARCH)
    expect(bodyOf(response).data).toHaveLength(MAX_USERS)
  })

  test('leaves out a user with no display name', async () => {
    stub.graph = () => ({
      status: 200,
      body: JSON.stringify({
        value: [
          { id: randomUUID(), displayName: null, mail: 'x@example.gov.uk' }
        ]
      })
    })

    const response = await search('Example')

    expect(response.statusCode).toBe(200)
    expect(bodyOf(response)).toEqual({ data: [], meta: { total: 0 } })
    expect(audit).not.toHaveBeenCalled()
  })

  test.each([
    ['Graph is unavailable', 'graph', () => ({ status: 503, body: '' })],
    ['Graph takes too long', 'graph', never],
    ['the token exchange times out', 'tokenEndpoint', never]
  ])(
    'fails with 503 DIRECTORY_UNAVAILABLE when %s',
    async (_scenario, part, answer) => {
      stub[part] = answer

      const response = await search('Example', { oid: randomUUID() })

      expect(response.statusCode).toBe(503)
      await expectResponseToMatchOpenApi(response, SEARCH)
      expect(codesOf(response)).toEqual(['DIRECTORY_UNAVAILABLE'])
      expect(audit).not.toHaveBeenCalled()
    }
  )

  test.each([
    ['one character', 'J', 'SEARCH_TERMS_TOO_SHORT'],
    ['more than 100 characters', 'e'.repeat(101), 'SEARCH_TERMS_TOO_LONG'],
    ['a search operator', 'Example*', 'INVALID_FORMAT']
  ])(
    'refuses search text with %s, without calling Entra ID',
    async (_scenario, searchText, code) => {
      const response = await search(searchText)

      expect(response.statusCode).toBe(400)
      await expectResponseToMatchOpenApi(response, SEARCH)
      expect(codesOf(response)).toEqual([code])
      expect(stub.exchanges).toEqual([])
      expect(stub.graphCalls).toEqual([])
    }
  )

  test('refuses a search of another type with 409 ID_MISMATCH', async () => {
    const response = await search('Example', { type: 'peopleSearches' })

    expect(response.statusCode).toBe(409)
    await expectResponseToMatchOpenApi(response, SEARCH)
    expect(codesOf(response)).toEqual(['ID_MISMATCH'])
  })

  test.each([
    ['a catalogue user', [roles.catalogueUser]],
    ['a data steward', [roles.dataSteward]],
    ['a user with no catalogue role', []],
    ['a user with only the DataOwner role', [roles.dataOwner]]
  ])(
    'refuses %s with 403 FORBIDDEN, without calling Entra ID',
    async (_scenario, userRoles) => {
      const response = await search('Example', { userRoles })

      expect(response.statusCode).toBe(403)
      await expectResponseToMatchOpenApi(response, SEARCH)
      expect(codesOf(response)).toEqual(['FORBIDDEN'])
      expect(stub.graphCalls).toEqual([])
    }
  )

  test('refuses a request with no token with 401', async () => {
    const response = await search('Example', { userRoles: null })

    expect(response.statusCode).toBe(401)
    await expectResponseToMatchOpenApi(response, SEARCH)
  })
})
