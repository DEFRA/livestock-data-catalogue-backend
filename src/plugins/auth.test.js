import { audit } from '@defra/cdp-auditing'
import {
  SignJWT,
  UnsecuredJWT,
  exportJWK,
  generateKeyPair,
  importJWK
} from 'jose'

import { everyone, roles } from '#/common/constants/roles.js'
import {
  API_CLIENT_ID,
  ISSUER,
  KEY_ID,
  TENANT_ID,
  UI_CLIENT_ID,
  entraEnv,
  nowInSeconds,
  serveSigningKeys,
  signAccessToken,
  testSigningKeys,
  testUser
} from '#test/helpers/access-tokens.js'

vi.mock('@defra/cdp-auditing', () => ({
  audit: vi.fn(),
  enableAuditing: vi.fn(),
  setAuditDestination: vi.fn()
}))

const OTHER_GUID = '99999999-8888-4777-8666-555555555555'
const SECOND_UI_CLIENT_ID = 'dddddddd-eeee-4fff-8000-111111111111'
const FIVE_MINUTES_IN_SECONDS = 5 * 60

const configuredEnv = entraEnv
const unconfiguredEnv = {
  ENTRA_TENANT_ID: '',
  ENTRA_CLIENT_ID: '',
  ENTRA_ALLOWED_CLIENT_IDS: ''
}

const testOnlyRoutes = [
  {
    method: 'GET',
    path: '/test-only/credentials',
    handler: (request) => request.auth.credentials
  },
  {
    method: 'GET',
    path: '/test-only/artifacts',
    handler: (request) => request.auth.artifacts
  },
  {
    method: 'GET',
    path: '/test-only/administration',
    options: { auth: { access: { scope: [roles.administrator] } } },
    handler: () => ({ message: 'success' })
  },
  {
    method: 'GET',
    path: '/test-only/everyone',
    options: { auth: { access: { scope: everyone } } },
    handler: () => ({ message: 'success' })
  },
  {
    method: 'GET',
    path: '/test-only/optional-sign-in',
    options: { auth: { mode: 'optional' } },
    handler: (request) => ({ signedIn: request.auth.isAuthenticated })
  }
]

let samePublicKeyWithPs256
let unknownSigningKey

async function createTestServer(env) {
  vi.resetModules()
  for (const [name, value] of Object.entries(env)) {
    vi.stubEnv(name, value)
  }
  const { createServer } = await import('#/server.js')
  return createServer()
}

// Some test-only routes deliberately break the start-up checks (no role, or
// optional auth) to test the auth scheme on its own, so they're added after
// start-up
async function initialiseWithTestRoutes(server) {
  await server.initialize()
  server.route(testOnlyRoutes)
}

async function initialiseAndRecordStartUpWarnings(server) {
  const warnSpy = vi.spyOn(server.logger, 'warn')
  await initialiseWithTestRoutes(server)
  // Copy the calls now: vitest clears spies before each test
  return warnSpy.mock.calls.map((args) => [...args])
}

function captureRequestLogs(server) {
  const logs = []
  server.ext('onRequest', (request, h) => {
    for (const level of ['warn', 'error']) {
      vi.spyOn(request.logger, level).mockImplementation((...args) => {
        logs.push({ level, args })
      })
    }
    return h.continue
  })
  return logs
}

function rejectedTokenLog(reason) {
  return {
    level: 'warn',
    args: [
      { event: { category: ['authentication'], outcome: 'failure', reason } },
      'Access token rejected'
    ]
  }
}

function callWithAuthorization(server, url, authorization) {
  return server.inject({
    method: 'GET',
    url,
    headers: authorization ? { authorization } : {}
  })
}

function callWithToken(server, url, token) {
  return callWithAuthorization(server, url, `Bearer ${token}`)
}

// Both refusals have the same body, so it never gives the reason
const UNAUTHORIZED_DOCUMENT = {
  errors: [{ status: '401', title: 'Unauthorized' }]
}

function expectMissingTokenResponse(response) {
  expect(response.statusCode).toBe(401)
  expect(response.headers['www-authenticate']).toBe('Bearer')
  expect(JSON.parse(response.payload)).toEqual(UNAUTHORIZED_DOCUMENT)
}

function expectInvalidTokenResponse(response) {
  expect(response.statusCode).toBe(401)
  expect(response.headers['www-authenticate']).toBe(
    'Bearer error="invalid_token"'
  )
  expect(JSON.parse(response.payload)).toEqual(UNAUTHORIZED_DOCUMENT)
}

beforeAll(async () => {
  const { privateKey } = await testSigningKeys()
  samePublicKeyWithPs256 = await importJWK(await exportJWK(privateKey), 'PS256')
  unknownSigningKey = (await generateKeyPair('RS256')).privateKey
})

afterAll(() => {
  vi.unstubAllEnvs()
  globalThis.fetchMock.resetMocks()
})

describe('#auth Microsoft Entra ID access tokens', () => {
  describe('When Microsoft Entra ID is configured', () => {
    let server
    let logs
    let startUpWarnings

    beforeAll(async () => {
      await serveSigningKeys()
      server = await createTestServer(configuredEnv)
      logs = captureRequestLogs(server)
      startUpWarnings = await initialiseAndRecordStartUpWarnings(server)
    })

    beforeEach(() => {
      logs.length = 0
    })

    afterAll(async () => {
      await server.stop({ timeout: 0 })
    })

    test('does not warn about missing configuration at start-up', () => {
      expect(startUpWarnings).toEqual([])
    })

    test('accepts a valid access token and gives routes only the user’s object ID and roles', async () => {
      const token = await signAccessToken({
        claims: { roles: [roles.dataSteward, roles.dataOwner] }
      })

      const response = await callWithToken(
        server,
        '/test-only/credentials',
        token
      )

      expect(response.statusCode).toBe(200)
      expect(JSON.parse(response.payload)).toEqual({
        user: { id: testUser.oid },
        scope: [roles.dataSteward, roles.dataOwner]
      })
      expect(response.payload).not.toContain(testUser.name)
      expect(response.payload).not.toContain(testUser.preferred_username)
      expect(logs).toEqual([])
    })

    test('keeps the validated token for the on-behalf-of exchange, apart from the credentials', async () => {
      const token = await signAccessToken({
        claims: { roles: [roles.dataSteward] }
      })

      const response = await callWithToken(
        server,
        '/test-only/artifacts',
        token
      )

      expect(response.statusCode).toBe(200)
      expect(JSON.parse(response.payload)).toEqual({ accessToken: token })
      expect(logs).toEqual([])
    })

    test('gives routes the user’s object ID in lower case', async () => {
      const token = await signAccessToken({
        claims: { oid: testUser.oid.toUpperCase().replace('0001', 'ABCD') }
      })

      const response = await callWithToken(
        server,
        '/test-only/credentials',
        token
      )

      expect(JSON.parse(response.payload).user.id).toBe(
        '00000000-0000-4000-8000-00000000abcd'
      )
    })

    test('accepts a token issued to the UI whatever the case of its client ID', async () => {
      const token = await signAccessToken({
        claims: { azp: UI_CLIENT_ID.toUpperCase() }
      })

      const response = await callWithToken(
        server,
        '/test-only/credentials',
        token
      )

      expect(response.statusCode).toBe(200)
    })

    test('accepts the Bearer scheme in lower case', async () => {
      const response = await callWithAuthorization(
        server,
        '/test-only/credentials',
        `bearer ${await signAccessToken()}`
      )

      expect(response.statusCode).toBe(200)
    })

    test('accepts a token issued for the api:// application ID URI', async () => {
      const token = await signAccessToken({
        audience: `api://${API_CLIENT_ID}`
      })

      const response = await callWithToken(
        server,
        '/test-only/credentials',
        token
      )

      expect(response.statusCode).toBe(200)
    })

    test('accepts a token that grants the API scope among other scopes', async () => {
      const token = await signAccessToken({
        claims: { scp: 'User.Read access_as_user' }
      })

      const response = await callWithToken(
        server,
        '/test-only/credentials',
        token
      )

      expect(response.statusCode).toBe(200)
    })

    test('gives a user with no roles an empty role list', async () => {
      const token = await signAccessToken({ claims: { roles: undefined } })

      const response = await callWithToken(
        server,
        '/test-only/credentials',
        token
      )

      expect(JSON.parse(response.payload).scope).toEqual([])
    })

    test('ignores roles the service does not define', async () => {
      const token = await signAccessToken({
        claims: { roles: [roles.administrator, 'Unknown.Role', 42] }
      })

      const response = await callWithToken(
        server,
        '/test-only/credentials',
        token
      )

      expect(JSON.parse(response.payload).scope).toEqual([roles.administrator])
    })

    test('needs a token on a route that sets no authentication of its own', async () => {
      const withoutToken = await server.inject({
        method: 'GET',
        url: '/test-only/credentials'
      })
      const withToken = await callWithToken(
        server,
        '/test-only/credentials',
        await signAccessToken()
      )

      expectMissingTokenResponse(withoutToken)
      expect(withToken.statusCode).toBe(200)
    })

    test('keeps the health check open without a token', async () => {
      const response = await server.inject({ method: 'GET', url: '/health' })

      expect(response.statusCode).toBe(200)
      expect(JSON.parse(response.payload)).toEqual({ message: 'success' })
      expect(globalThis.fetchMock.requests()).toHaveLength(0)
    })

    test('refuses a signed-in user without the Administrator role', async () => {
      const token = await signAccessToken({
        claims: { roles: [roles.dataSteward] }
      })

      const response = await callWithToken(
        server,
        '/test-only/administration',
        token
      )

      expect(response.statusCode).toBe(403)
    })

    describe('a route for everyone with a catalogue role', () => {
      test.each([
        ['no roles', []],
        ['only the DataOwner role', [roles.dataOwner]],
        ['only roles the service does not define', ['Unknown.Role']]
      ])('refuses a user with %s', async (_scenario, userRoles) => {
        const token = await signAccessToken({ claims: { roles: userRoles } })

        const response = await callWithToken(
          server,
          '/test-only/everyone',
          token
        )

        expect(response.statusCode).toBe(403)
        expect(JSON.parse(response.payload).errors).toEqual([
          expect.objectContaining({ status: '403', code: 'FORBIDDEN' })
        ])
      })

      test.each([
        [roles.catalogueUser],
        [roles.dataSteward],
        [roles.administrator]
      ])('lets in a user with the %s role', async (role) => {
        const token = await signAccessToken({
          claims: { roles: [role, roles.dataOwner] }
        })

        const response = await callWithToken(
          server,
          '/test-only/everyone',
          token
        )

        expect(response.statusCode).toBe(200)
      })
    })

    test('lets a signed-in Administrator use an Administrator route', async () => {
      const token = await signAccessToken({
        claims: { roles: [roles.administrator] }
      })

      const response = await callWithToken(
        server,
        '/test-only/administration',
        token
      )

      expect(response.statusCode).toBe(200)
    })

    test('does not treat a rejected token as an anonymous request on an optional sign-in route', async () => {
      const withoutToken = await server.inject({
        method: 'GET',
        url: '/test-only/optional-sign-in'
      })
      const withExpiredToken = await callWithToken(
        server,
        '/test-only/optional-sign-in',
        await signAccessToken({
          expiresAt: nowInSeconds() - FIVE_MINUTES_IN_SECONDS
        })
      )
      const withMalformedToken = await callWithToken(
        server,
        '/test-only/optional-sign-in',
        'not a-token'
      )

      expect(withoutToken.statusCode).toBe(200)
      expect(JSON.parse(withoutToken.payload)).toEqual({ signedIn: false })
      expectInvalidTokenResponse(withExpiredToken)
      expectInvalidTokenResponse(withMalformedToken)
    })

    describe('rejects a request with no bearer token', () => {
      test.each([
        ['there is no Authorization header', undefined],
        [
          'the Authorization header uses the Basic scheme',
          'Basic dGVzdDp0ZXN0'
        ],
        ['the Bearer scheme has no token', 'Bearer ']
      ])('when %s', async (_scenario, authorization) => {
        const response = await callWithAuthorization(
          server,
          '/test-only/credentials',
          authorization
        )

        expectMissingTokenResponse(response)
        expect(logs).toEqual([rejectedTokenLog('ERR_BEARER_TOKEN_MISSING')])
      })

      test('sends at most 100 refusals a minute for each reason to the audit stream, and still logs every one', async () => {
        const fresh = await createTestServer(configuredEnv)
        const freshLogs = captureRequestLogs(fresh)
        await initialiseWithTestRoutes(fresh)
        // One minute throughout, whatever the clock does
        const clock = vi
          .spyOn(Date, 'now')
          .mockReturnValue(Date.UTC(2026, 11, 1, 9, 0, 30))

        try {
          for (let request = 0; request < 101; request++) {
            await callWithAuthorization(fresh, '/test-only/credentials')
          }

          expect(audit).toHaveBeenCalledTimes(100)
          expect(freshLogs).toHaveLength(101)

          // Another reason is still sent, and so is the first in the next
          // minute
          await callWithAuthorization(
            fresh,
            '/test-only/credentials',
            'Bearer not a-token'
          )
          clock.mockReturnValue(Date.UTC(2026, 11, 1, 9, 1, 30))
          await callWithAuthorization(fresh, '/test-only/credentials')

          expect(audit).toHaveBeenCalledTimes(102)
          expect(freshLogs).toHaveLength(103)
          expect(
            audit.mock.calls.slice(100).map(([event]) => event.event.reason)
          ).toEqual(['ERR_BEARER_TOKEN_MALFORMED', 'ERR_BEARER_TOKEN_MISSING'])
        } finally {
          clock.mockRestore()
          await fresh.stop({ timeout: 0 })
        }
      })

      test('sends the refusal to the audit stream for the SOC, with its reason only', async () => {
        await callWithAuthorization(server, '/test-only/credentials')

        expect(audit).toHaveBeenCalledTimes(1)
        expect(audit).toHaveBeenCalledWith(
          {
            event: {
              category: ['authentication'],
              type: ['denied'],
              outcome: 'failure',
              reason: 'ERR_BEARER_TOKEN_MISSING'
            }
          },
          'Access token rejected'
        )
      })
    })

    describe('rejects a request with an unacceptable token', () => {
      const unacceptableTokens = [
        [
          'the bearer token contains a space',
          () => 'not a-token',
          'ERR_BEARER_TOKEN_MALFORMED'
        ],
        [
          'the bearer token contains characters a token cannot have',
          () => 'to%ken',
          'ERR_BEARER_TOKEN_MALFORMED'
        ],
        ['the token is not a JWT', () => 'not-a-jwt', 'ERR_JWS_INVALID'],
        [
          'the token is signed with a key Entra did not publish',
          () => signAccessToken({ key: unknownSigningKey }),
          'ERR_JWS_SIGNATURE_VERIFICATION_FAILED'
        ],
        [
          'the token is signed with PS256 instead of RS256',
          () =>
            signAccessToken({
              algorithm: 'PS256',
              key: samePublicKeyWithPs256
            }),
          'ERR_JOSE_ALG_NOT_ALLOWED'
        ],
        [
          'the token is signed with HS256',
          () =>
            signAccessToken({ algorithm: 'HS256', key: new Uint8Array(32) }),
          'ERR_JOSE_ALG_NOT_ALLOWED'
        ],
        [
          'the token is unsigned (alg none)',
          () =>
            new UnsecuredJWT({ ...testUser, scp: 'access_as_user' })
              .setIssuer(ISSUER)
              .setAudience(API_CLIENT_ID)
              .setExpirationTime('5m')
              .encode(),
          'ERR_JOSE_ALG_NOT_ALLOWED'
        ],
        [
          'the token was issued by another tenant',
          () =>
            signAccessToken({
              issuer: `https://login.microsoftonline.com/${OTHER_GUID}/v2.0`
            }),
          'ERR_JWT_CLAIM_VALIDATION_FAILED: iss'
        ],
        [
          'the token is a v1.0 token',
          () =>
            signAccessToken({
              issuer: `https://sts.windows.net/${TENANT_ID}/`
            }),
          'ERR_JWT_CLAIM_VALIDATION_FAILED: iss'
        ],
        [
          'the token was issued for another application',
          () => signAccessToken({ audience: OTHER_GUID }),
          'ERR_JWT_CLAIM_VALIDATION_FAILED: aud'
        ],
        [
          'the token was issued for the UI’s App Registration, not the API’s',
          () => signAccessToken({ audience: UI_CLIENT_ID }),
          'ERR_JWT_CLAIM_VALIDATION_FAILED: aud'
        ],
        [
          'the token was issued to another client application in the tenant',
          () => signAccessToken({ claims: { azp: OTHER_GUID } }),
          'ERR_CLIENT_NOT_ALLOWED'
        ],
        [
          'the token does not say which client application it was issued to',
          () => signAccessToken({ claims: { azp: undefined } }),
          'ERR_CLIENT_NOT_ALLOWED'
        ],
        [
          'the token’s user object ID is not a GUID',
          () => signAccessToken({ claims: { oid: 'not-a-guid' } }),
          'ERR_OBJECT_ID_INVALID'
        ],
        [
          'the token has expired',
          () =>
            signAccessToken({
              expiresAt: nowInSeconds() - FIVE_MINUTES_IN_SECONDS
            }),
          'ERR_JWT_EXPIRED: exp'
        ],
        [
          'the token is not valid yet',
          () =>
            signAccessToken({
              notBefore: nowInSeconds() + FIVE_MINUTES_IN_SECONDS
            }),
          'ERR_JWT_CLAIM_VALIDATION_FAILED: nbf'
        ],
        [
          'the token has no expiry',
          () =>
            testSigningKeys().then(({ privateKey }) =>
              new SignJWT({
                ...testUser,
                azp: UI_CLIENT_ID,
                scp: 'access_as_user'
              })
                .setProtectedHeader({ alg: 'RS256', kid: KEY_ID })
                .setIssuer(ISSUER)
                .setAudience(API_CLIENT_ID)
                .sign(privateKey)
            ),
          'ERR_JWT_CLAIM_VALIDATION_FAILED: exp'
        ],
        [
          'the token has no user object ID',
          () => signAccessToken({ claims: { oid: undefined } }),
          'ERR_JWT_CLAIM_VALIDATION_FAILED: oid'
        ],
        [
          'the token is an app-only token with no delegated scope',
          () =>
            signAccessToken({
              claims: { scp: undefined, roles: [roles.administrator] }
            }),
          'ERR_SCOPE_NOT_GRANTED'
        ],
        [
          'the token is an ID token rather than an access token',
          () =>
            signAccessToken({
              claims: { scp: undefined, roles: undefined, nonce: 'test-nonce' }
            }),
          'ERR_SCOPE_NOT_GRANTED'
        ],
        [
          'the token grants a different scope',
          () => signAccessToken({ claims: { scp: 'User.Read' } }),
          'ERR_SCOPE_NOT_GRANTED'
        ]
      ]

      test.each(unacceptableTokens)(
        'when %s',
        async (_scenario, buildToken, expectedReason) => {
          const response = await callWithToken(
            server,
            '/test-only/credentials',
            await buildToken()
          )

          expectInvalidTokenResponse(response)
          expect(logs).toEqual([rejectedTokenLog(expectedReason)])
        }
      )
    })

    test('logs why a token was rejected without the token or personal details', async () => {
      const token = await signAccessToken({
        audience: OTHER_GUID,
        claims: { roles: [roles.administrator] }
      })

      await callWithToken(server, '/test-only/credentials', token)

      const logged = JSON.stringify(logs)
      expect(logged).not.toContain(token)
      expect(logged).not.toContain(testUser.oid)
      expect(logged).not.toContain(testUser.name)
      expect(logged).not.toContain(testUser.preferred_username)
      expect(logged).not.toContain(OTHER_GUID)
    })
  })

  describe('When more than one client application is allowed', () => {
    let server

    beforeAll(async () => {
      await serveSigningKeys()
      server = await createTestServer({
        ...configuredEnv,
        ENTRA_ALLOWED_CLIENT_IDS: `${UI_CLIENT_ID}, ${SECOND_UI_CLIENT_ID}`
      })
      await initialiseWithTestRoutes(server)
    })

    afterAll(async () => {
      await server.stop({ timeout: 0 })
    })

    test('accepts a token issued to any of them', async () => {
      const token = await signAccessToken({
        claims: { azp: SECOND_UI_CLIENT_ID }
      })

      const response = await callWithToken(
        server,
        '/test-only/credentials',
        token
      )

      expect(response.statusCode).toBe(200)
    })
  })

  describe('When the signing keys cannot be fetched', () => {
    let server
    let logs

    beforeAll(async () => {
      server = await createTestServer(configuredEnv)
      logs = captureRequestLogs(server)
      await initialiseWithTestRoutes(server)
    })

    beforeEach(() => {
      logs.length = 0
    })

    afterAll(async () => {
      await server.stop({ timeout: 0 })
    })

    test.each([
      [
        'Entra returns an error',
        () => globalThis.fetchMock.mockResponse({ status: 503, body: '' }),
        'ERR_JOSE_GENERIC',
        undefined
      ],
      [
        'Entra returns something that is not a key set',
        () =>
          globalThis.fetchMock.mockResponse({
            body: JSON.stringify({ keys: 'not-a-key-list' })
          }),
        'ERR_JWKS_INVALID',
        undefined
      ],
      [
        'Entra cannot be reached',
        () =>
          globalThis.fetchMock.mockReject(
            new TypeError('fetch failed', {
              cause: { code: 'ECONNREFUSED' }
            })
          ),
        'TypeError',
        { code: 'ECONNREFUSED' }
      ]
    ])(
      'rejects a valid token with a 401 and logs only an error code when %s',
      async (_scenario, breakSigningKeys, expectedReason, expectedError) => {
        breakSigningKeys()

        const response = await callWithToken(
          server,
          '/test-only/credentials',
          await signAccessToken()
        )

        expectInvalidTokenResponse(response)
        const event = {
          category: ['authentication'],
          outcome: 'failure',
          reason: expectedReason
        }
        expect(logs).toEqual([
          {
            level: 'error',
            args: [
              expectedError ? { event, error: expectedError } : { event },
              'Access token could not be verified'
            ]
          }
        ])
        expect(JSON.stringify(logs)).not.toMatch(
          /Expected 200|malformed|fetch failed/
        )
      }
    )
  })

  describe('When Microsoft Entra ID is not configured', () => {
    let server
    let logs
    let startUpWarnings

    beforeAll(async () => {
      await serveSigningKeys()
      server = await createTestServer(unconfiguredEnv)
      logs = captureRequestLogs(server)
      startUpWarnings = await initialiseAndRecordStartUpWarnings(server)
    })

    afterAll(async () => {
      await server.stop({ timeout: 0 })
    })

    test('warns once at start-up that protected routes will refuse every request, and that Microsoft Graph calls will fail closed', () => {
      expect(startUpWarnings).toEqual([
        [
          'Microsoft Entra ID is not configured (ENTRA_TENANT_ID, ENTRA_CLIENT_ID, ENTRA_ALLOWED_CLIENT_IDS): every protected route will return 401'
        ],
        [
          'Microsoft Entra ID is not configured (ENTRA_TENANT_ID, ENTRA_CLIENT_ID): people routes that need Microsoft Graph will return 503 DIRECTORY_UNAVAILABLE'
        ]
      ])
    })

    test('rejects a well-formed token on a protected route without calling Entra', async () => {
      const response = await callWithToken(
        server,
        '/test-only/credentials',
        await signAccessToken()
      )

      expectInvalidTokenResponse(response)
      expect(globalThis.fetchMock.requests()).toHaveLength(0)
      expect(logs).toEqual([rejectedTokenLog('ERR_AUTH_NOT_CONFIGURED')])
    })

    test('keeps the health check open', async () => {
      const response = await server.inject({ method: 'GET', url: '/health' })

      expect(response.statusCode).toBe(200)
    })
  })
})
