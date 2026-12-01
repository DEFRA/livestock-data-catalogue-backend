import { roles } from '#/common/constants/roles.js'
import {
  bearerHeaders,
  entraEnv,
  serveSigningKeys,
  testUser
} from '#test/helpers/access-tokens.js'
import { expectResponseToMatchOpenApi } from '#test/helpers/openapi.js'

const JSON_API = 'application/vnd.api+json'
const OPERATION = { method: 'GET', path: '/v1/me' }

describe('#GET /v1/me', () => {
  let server

  beforeAll(async () => {
    vi.resetModules()
    for (const [name, value] of Object.entries(entraEnv)) {
      vi.stubEnv(name, value)
    }
    await serveSigningKeys()
    const { createServer } = await import('#/server.js')
    server = await createServer()
    await server.initialize()
  })

  afterAll(async () => {
    await server.stop({ timeout: 0 })
    vi.unstubAllEnvs()
    globalThis.fetchMock.resetMocks()
  })

  async function getSignedInUser(userRoles, { url = '/v1/me', headers } = {}) {
    return server.inject({
      method: 'GET',
      url,
      headers: {
        accept: JSON_API,
        ...(await bearerHeaders(userRoles)),
        ...headers
      }
    })
  }

  test.each([
    ['a catalogue user', [roles.catalogueUser], [roles.catalogueUser]],
    ['a data steward', [roles.dataSteward], [roles.dataSteward]],
    ['a catalogue administrator', [roles.administrator], [roles.administrator]],
    [
      'a data steward who is also an administrator',
      [roles.administrator, roles.dataSteward],
      [roles.dataSteward, roles.administrator]
    ],
    [
      'a catalogue user who also has the DataOwner role, which is left out',
      [roles.dataOwner, roles.catalogueUser],
      [roles.catalogueUser]
    ]
  ])(
    'tells %s who they are and their catalogue roles',
    async (_scenario, userRoles, expectedRoles) => {
      const response = await getSignedInUser(userRoles)

      expect(response.statusCode).toBe(200)
      await expectResponseToMatchOpenApi(response, OPERATION)
      expect(response.headers['content-type']).toBe(JSON_API)
      expect(response.headers['cache-control']).toBe('no-store')
      expect(JSON.parse(response.payload)).toEqual({
        data: {
          type: 'signedInUsers',
          id: testUser.oid,
          attributes: { roles: expectedRoles },
          links: { self: '/v1/me' }
        }
      })
    }
  )

  test('never returns the user’s name or email address', async () => {
    const response = await getSignedInUser([roles.catalogueUser])

    expect(response.payload).not.toContain(testUser.name)
    expect(response.payload).not.toContain(testUser.preferred_username)
  })

  test.each([
    ['no catalogue role', []],
    ['only the DataOwner role', [roles.dataOwner]]
  ])(
    'refuses a user with %s with 403 FORBIDDEN',
    async (_scenario, userRoles) => {
      const response = await getSignedInUser(userRoles)

      expect(response.statusCode).toBe(403)
      expect(JSON.parse(response.payload).errors).toEqual([
        expect.objectContaining({ status: '403', code: 'FORBIDDEN' })
      ])
    }
  )

  test('refuses a request with no token with 401', async () => {
    const response = await server.inject({ method: 'GET', url: '/v1/me' })

    expect(response.statusCode).toBe(401)
    await expectResponseToMatchOpenApi(response, OPERATION)
    expect(response.headers['www-authenticate']).toBe('Bearer')
  })

  test('refuses a query parameter, including a nested one, with 400 INVALID_QUERY_PARAMETER', async () => {
    const response = await getSignedInUser([roles.catalogueUser], {
      url: '/v1/me?filter[a][b]=x'
    })

    expect(response.statusCode).toBe(400)
    await expectResponseToMatchOpenApi(response, OPERATION)
    expect(JSON.parse(response.payload).errors).toEqual([
      expect.objectContaining({
        code: 'INVALID_QUERY_PARAMETER',
        source: { parameter: 'filter[a][b]' }
      })
    ])
  })

  test('refuses a query parameter name over 100 characters without sending it back', async () => {
    const response = await getSignedInUser([roles.catalogueUser], {
      url: `/v1/me?${'p'.repeat(101)}=1`
    })

    expect(response.statusCode).toBe(400)
    await expectResponseToMatchOpenApi(response, OPERATION)
    expect(response.payload).not.toContain('p'.repeat(101))
  })

  test('refuses a request that only accepts plain JSON with 406 NOT_ACCEPTABLE', async () => {
    const response = await getSignedInUser([roles.catalogueUser], {
      headers: { accept: 'application/json' }
    })

    expect(response.statusCode).toBe(406)
    await expectResponseToMatchOpenApi(response, OPERATION)
  })
})
