import Hapi from '@hapi/hapi'
import { WebIdentityTokenProvider } from '@defra/hapi-auth-oidc'

import { directoryFailures } from '#/clients/directory-failures.js'
import {
  directoryCallerOf,
  peopleDirectory
} from '#/plugins/people-directory.js'

vi.mock('@defra/hapi-auth-oidc', () => ({
  WebIdentityTokenProvider: vi.fn()
}))

const TENANT_ID = '11111111-2222-4333-8444-555555555555'
const CLIENT_ID = 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee'
const USER_ID = '00000000-0000-4000-8000-000000000001'
const ACCESS_TOKEN = 'user.access.token'
const PERSON_ID = '00000000-0000-4000-8000-0000000000a1'

const microsoftGraph = Object.freeze({
  baseUrl: 'https://graph.microsoft.com/v1.0',
  timeoutMilliseconds: 1000,
  tokenTimeoutMilliseconds: 1000,
  federatedCredentialAudience: 'api://AzureADTokenExchange',
  peopleCacheSeconds: 600
})

function entra(overrides = {}) {
  return {
    authorityUrl: 'https://login.microsoftonline.com',
    tenantId: TENANT_ID,
    clientId: CLIENT_ID,
    ...overrides
  }
}

// A server with a stand-in for the Entra ID strategy, and a route that
// reads one person
async function startServer(entraSettings) {
  const server = Hapi.server()
  const logger = { warn: vi.fn() }
  server.decorate('server', 'logger', logger)
  server.auth.scheme('test', () => ({
    authenticate: (_request, h) =>
      h.authenticated({
        credentials: { user: { id: USER_ID }, scope: [] },
        artifacts: { accessToken: ACCESS_TOKEN }
      })
  }))
  server.auth.strategy('test', 'test')
  await server.register({
    plugin: peopleDirectory,
    options: { entra: entraSettings, microsoftGraph }
  })
  server.route({
    method: 'GET',
    path: '/person',
    options: { auth: 'test' },
    handler: async (request) => {
      const caller = directoryCallerOf(request)
      try {
        return {
          caller,
          person: await request.peopleDirectory.readPerson(caller, PERSON_ID)
        }
      } catch (error) {
        return { caller, failure: error.code }
      }
    }
  })
  await server.initialize()
  return { server, logger }
}

describe('#peopleDirectory plugin', () => {
  afterEach(() => {
    globalThis.fetchMock.resetMocks()
  })

  test("gives the signed-in user's ID and validated token as the directory caller", async () => {
    const { server } = await startServer(entra({ tenantId: '' }))

    const { result } = await server.inject('/person')

    expect(result.caller).toEqual({
      userId: USER_ID,
      accessToken: ACCESS_TOKEN
    })
  })

  test.each([
    ['the tenant ID', { tenantId: '' }],
    ['the client ID', { clientId: '' }]
  ])(
    'starts without %s, warns, and fails every directory call closed without calling out',
    async (_scenario, missing) => {
      const { server, logger } = await startServer(entra(missing))

      const { result } = await server.inject('/person')

      expect(result.failure).toBe(directoryFailures.notConfigured)
      expect(logger.warn).toHaveBeenCalledWith(
        expect.stringContaining(
          'people routes that need Microsoft Graph will return 503 DIRECTORY_UNAVAILABLE'
        )
      )
      expect(globalThis.fetchMock.requests()).toHaveLength(0)
      expect(WebIdentityTokenProvider).not.toHaveBeenCalled()
    }
  )

  test("exchanges the user's token at the tenant's token endpoint, then reads Graph with it", async () => {
    WebIdentityTokenProvider.mockImplementation(function () {
      return {
        stsClient: { config: { credentials: vi.fn() }, send: vi.fn() },
        getCredentials: vi.fn().mockResolvedValue('web.identity.token')
      }
    })
    globalThis.fetchMock.mockResponse((request) =>
      request.url.startsWith('https://login.microsoftonline.com/')
        ? {
            status: 200,
            body: JSON.stringify({
              token_type: 'Bearer',
              expires_in: 3600,
              access_token: 'graph.token'
            })
          }
        : {
            status: 200,
            body: JSON.stringify({
              id: PERSON_ID,
              displayName: 'Example Person',
              mail: 'example.person@example.gov.uk'
            })
          }
    )
    const { server, logger } = await startServer(entra())

    const { result } = await server.inject('/person')

    expect(result.person).toEqual({
      status: 'found',
      name: 'Example Person',
      emailAddress: 'example.person@example.gov.uk'
    })
    expect(logger.warn).not.toHaveBeenCalled()
    expect(WebIdentityTokenProvider).toHaveBeenCalledWith({
      audience: ['api://AzureADTokenExchange']
    })
    const [exchange, graphCall] = globalThis.fetchMock.requests()
    expect(exchange.url).toBe(
      `https://login.microsoftonline.com/${TENANT_ID}/oauth2/v2.0/token`
    )
    const form = new URLSearchParams(await exchange.text())
    expect(form.get('client_id')).toBe(CLIENT_ID)
    expect(form.get('assertion')).toBe(ACCESS_TOKEN)
    expect(form.get('scope')).toBe(
      'https://graph.microsoft.com/User.ReadBasic.All'
    )
    expect(graphCall.url).toMatch(
      /^https:\/\/graph\.microsoft\.com\/v1\.0\/users\//
    )
    expect(graphCall.headers.get('authorization')).toBe('Bearer graph.token')
  })
})
