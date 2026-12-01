import { roles } from '#/common/constants/roles.js'
import {
  bearerHeaders,
  entraEnv,
  serveSigningKeys
} from '#test/helpers/access-tokens.js'
import { expectResponseToMatchOpenApi } from '#test/helpers/openapi.js'

// Any value will do: the token and the role are checked before parameters
const PATH_PARAMETER = /\{[^}]+\}/g
const SAMPLE_PATH_VALUE = '00000000-0000-4000-8000-000000000099'

// Every route the service registers, from Hapi's own table, so a new route
// can't miss these checks (threat model ST2, T27 and T28)
describe('#authorisation on every route', () => {
  let server
  let routes

  beforeAll(async () => {
    vi.resetModules()
    for (const [name, value] of Object.entries(entraEnv)) {
      vi.stubEnv(name, value)
    }
    await serveSigningKeys()
    const { createServer } = await import('#/server.js')
    server = await createServer()
    await server.initialize()
    routes = server
      .table()
      .filter((route) => route.path !== '/health')
      .map((route) => ({
        operation: { method: route.method, path: route.path },
        request: {
          method: route.method.toUpperCase(),
          url: route.path.replaceAll(PATH_PARAMETER, SAMPLE_PATH_VALUE)
        }
      }))
  })

  afterAll(async () => {
    await server.stop({ timeout: 0 })
    vi.unstubAllEnvs()
    globalThis.fetchMock.resetMocks()
  })

  test('has routes to check', () => {
    expect(routes.length).toBeGreaterThan(0)
  })

  test('refuses a request with no token with 401 on every route', async () => {
    for (const { operation, request } of routes) {
      const response = await server.inject(request)

      expect(response.statusCode, `${request.method} ${request.url}`).toBe(401)
      await expectResponseToMatchOpenApi(response, operation)
    }
  })

  test.each([
    ['no catalogue role', []],
    ['only the DataOwner role', [roles.dataOwner]]
  ])(
    'refuses a user with %s with 403 FORBIDDEN on every route',
    async (_scenario, userRoles) => {
      for (const { operation, request } of routes) {
        const response = await server.inject({
          ...request,
          headers: await bearerHeaders(userRoles)
        })

        expect(response.statusCode, `${request.method} ${request.url}`).toBe(
          403
        )
        expect(JSON.parse(response.payload).errors[0].code).toBe('FORBIDDEN')
        await expectResponseToMatchOpenApi(response, operation)
      }
    }
  )
})
