import Hapi from '@hapi/hapi'
import { WebIdentityTokenProvider } from '@defra/hapi-auth-oidc'

import {
  DirectoryUnavailableError,
  directoryFailures
} from '#/clients/directory-failures.js'
import {
  callDirectory,
  describePeople,
  directoryCallerOf,
  peopleDirectory
} from '#/plugins/people-directory.js'
import { webIdentityToken } from '#test/helpers/web-identity.js'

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
        getCredentials: vi.fn().mockResolvedValue(webIdentityToken())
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
      audience: ['api://AzureADTokenExchange'],
      earlyRefreshMs: 60_000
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

describe('#callDirectory', () => {
  function requestWith(peopleDirectoryStandIn) {
    return {
      auth: {
        credentials: { user: { id: USER_ID } },
        artifacts: { accessToken: ACCESS_TOKEN }
      },
      logger: { error: vi.fn() },
      peopleDirectory: peopleDirectoryStandIn
    }
  }

  test('gives the call the directory and the caller, and passes on its answer', async () => {
    const directory = { readPerson: vi.fn().mockResolvedValue('answer') }
    const request = requestWith(directory)

    await expect(
      callDirectory(request, (given, caller) => given.readPerson(caller))
    ).resolves.toBe('answer')
    expect(directory.readPerson).toHaveBeenCalledWith({
      userId: USER_ID,
      accessToken: ACCESS_TOKEN
    })
  })

  test('answers a directory failure with 503 DIRECTORY_UNAVAILABLE, and logs it', async () => {
    const request = requestWith({})

    const error = await callDirectory(request, () => {
      throw new DirectoryUnavailableError(directoryFailures.graphTimedOut)
    }).catch((caught) => caught)

    expect(error.output.statusCode).toBe(503)
    expect(error.data.jsonApiErrors).toEqual([
      expect.objectContaining({ code: 'DIRECTORY_UNAVAILABLE' })
    ])
    expect(request.logger.error).toHaveBeenCalledTimes(1)
  })

  test('passes on any other error, such as a coding mistake', async () => {
    const bug = new TypeError('a coding mistake')
    const request = requestWith({})

    await expect(
      callDirectory(request, () => {
        throw bug
      })
    ).rejects.toBe(bug)
    expect(request.logger.error).not.toHaveBeenCalled()
  })
})

describe('#describePeople', () => {
  test('logs a directory failure and still gives the details it has', async () => {
    const details = new Map()
    const failure = new DirectoryUnavailableError(
      directoryFailures.graphThrottled
    )
    const request = {
      auth: {
        credentials: { user: { id: USER_ID } },
        artifacts: { accessToken: ACCESS_TOKEN }
      },
      logger: { error: vi.fn() },
      peopleDirectory: {
        describePeople: vi.fn().mockResolvedValue({ details, failure })
      }
    }

    await expect(describePeople(request, [PERSON_ID])).resolves.toBe(details)
    expect(request.logger.error).toHaveBeenCalledTimes(1)
  })
})
