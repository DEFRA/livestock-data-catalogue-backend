import { everyone, roles } from '#/common/constants/roles.js'
import { rateLimitKinds, rateLimitedAs } from '#/plugins/rate-limit.js'
import {
  entraEnv,
  serveSigningKeys,
  signAccessToken,
  testUser
} from '#test/helpers/access-tokens.js'

const OTHER_USER_ID = '00000000-0000-4000-8000-000000000002'
const JSON_API = 'application/vnd.api+json'

function testRoute(method, path, kind) {
  return {
    method,
    path,
    options: {
      auth: { access: { scope: everyone } },
      ...(kind && { plugins: rateLimitedAs(kind) })
    },
    handler: () => ({ meta: { ok: true } })
  }
}

const testOnlyRoutes = [
  testRoute('GET', '/test-only/searches', rateLimitKinds.searches),
  testRoute(
    'POST',
    '/test-only/people-searches',
    rateLimitKinds.peopleSearches
  ),
  testRoute('POST', '/test-only/changes', rateLimitKinds.changes),
  testRoute('POST', '/test-only/keywords', rateLimitKinds.keywords),
  testRoute('GET', '/test-only/not-limited')
]

async function createTestServer(env) {
  vi.resetModules()
  for (const [name, value] of Object.entries({ ...entraEnv, ...env })) {
    vi.stubEnv(name, value)
  }
  const { createServer } = await import('#/server.js')
  return createServer()
}

describe('#rateLimiter', () => {
  let server
  let warnings
  // Each test runs in a minute of its own, so no count carries over
  let minute = 0

  async function call(method, url, { oid = testUser.oid } = {}) {
    const token = await signAccessToken({
      claims: { oid, roles: [roles.catalogueUser] }
    })
    return server.inject({
      method,
      url,
      headers: {
        authorization: `Bearer ${token}`,
        ...(method === 'POST' && { 'content-type': JSON_API })
      }
    })
  }

  async function callTimes(times, method, url, options) {
    const responses = []
    for (let index = 0; index < times; index++) {
      responses.push(await call(method, url, options))
    }
    return responses
  }

  beforeAll(async () => {
    await serveSigningKeys()
    server = await createTestServer({
      RATE_LIMIT_SEARCHES_PER_MINUTE: '2',
      RATE_LIMIT_CHANGES_PER_MINUTE: '1',
      RATE_LIMIT_KEYWORDS_PER_MINUTE: '3'
    })
    server.route(testOnlyRoutes)
    server.ext('onRequest', (request, h) => {
      vi.spyOn(request.logger, 'warn').mockImplementation((...args) => {
        warnings.push(args)
      })
      return h.continue
    })
    await server.initialize()
  })

  beforeEach(() => {
    warnings = []
    minute += 2
    // 30 seconds into a minute, so every request in a test is in one window
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date(Date.UTC(2026, 11, 1, 12, minute, 30)))
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  afterAll(async () => {
    await server.stop({ timeout: 0 })
    vi.unstubAllEnvs()
    globalThis.fetchMock.resetMocks()
  })

  test('lets a user search up to the limit, then refuses with 429 TOO_MANY_REQUESTS and Retry-After', async () => {
    const responses = await callTimes(3, 'GET', '/test-only/searches')

    expect(responses.map((response) => response.statusCode)).toEqual([
      200, 200, 429
    ])
    const refused = responses[2]
    expect(refused.headers['retry-after']).toBe('30')
    expect(JSON.parse(refused.payload)).toEqual({
      errors: [
        {
          status: '429',
          code: 'TOO_MANY_REQUESTS',
          title: 'Too many requests',
          detail: 'You have made too many requests. Wait, then try again'
        }
      ]
    })
  })

  test('logs a security event with the user’s object ID when the limit is reached', async () => {
    await callTimes(3, 'GET', '/test-only/searches')

    expect(warnings).toEqual([
      [
        {
          event: {
            category: ['web'],
            type: ['denied'],
            outcome: 'failure',
            reason: 'ERR_RATE_LIMIT_REACHED'
          },
          user: { id: testUser.oid },
          rateLimit: { kind: 'searches' }
        },
        'Rate limit reached'
      ]
    ])
  })

  test('limits changes with their own limit', async () => {
    const responses = await callTimes(2, 'POST', '/test-only/changes')

    expect(responses.map((response) => response.statusCode)).toEqual([200, 429])
  })

  test('A8: limits finding or adding keywords with their own limit, counted apart from other changes', async () => {
    await callTimes(2, 'POST', '/test-only/changes')

    const responses = await callTimes(4, 'POST', '/test-only/keywords')

    expect(responses.map((response) => response.statusCode)).toEqual([
      200, 200, 200, 429
    ])
    expect(warnings.at(-1)[0].rateLimit).toEqual({ kind: 'keywords' })
  })

  test('counts each user separately', async () => {
    await callTimes(2, 'GET', '/test-only/searches')

    const otherUser = await call('GET', '/test-only/searches', {
      oid: OTHER_USER_ID
    })

    expect(otherUser.statusCode).toBe(200)
  })

  test('counts people searches separately from other searches, with the same limit', async () => {
    await callTimes(2, 'GET', '/test-only/searches')

    const responses = await callTimes(3, 'POST', '/test-only/people-searches')

    expect(responses.map((response) => response.statusCode)).toEqual([
      200, 200, 429
    ])
  })

  test('does not limit a route that names no limit', async () => {
    const responses = await callTimes(5, 'GET', '/test-only/not-limited')

    expect(responses.every((response) => response.statusCode === 200)).toBe(
      true
    )
  })

  test('starts counting again in the next minute', async () => {
    await callTimes(3, 'GET', '/test-only/searches')

    vi.setSystemTime(new Date(Date.UTC(2026, 11, 1, 12, minute + 1, 0)))

    expect((await call('GET', '/test-only/searches')).statusCode).toBe(200)
  })

  test('fails closed if a rate-limited route somehow has no signed-in user', async () => {
    server.route({
      method: 'GET',
      path: '/test-only/limited-without-token',
      options: { auth: false, plugins: rateLimitedAs('searches') },
      handler: () => ({ meta: { ok: true } })
    })

    const response = await server.inject({
      method: 'GET',
      url: '/test-only/limited-without-token'
    })

    expect(response.statusCode).toBe(500)
  })
})

describe('#rateLimiter settings', () => {
  afterEach(() => {
    vi.unstubAllEnvs()
  })

  test('refuses to start when a route names a rate limit that does not exist', async () => {
    const server = await createTestServer({})
    server.route(testRoute('GET', '/test-only/unknown-limit', 'downloads'))

    await expect(server.initialize()).rejects.toThrow(
      "These routes name a rate limit that doesn't exist: GET /test-only/unknown-limit"
    )
    await server.stop({ timeout: 0 })
  })

  test.each([['POST'], ['PUT'], ['PATCH'], ['DELETE'], ['*'], ['PURGE']])(
    'refuses to start when a %s route names no rate limit, as every change is limited',
    async (method) => {
      const server = await createTestServer({})
      server.route(testRoute(method, '/test-only/unlimited-change'))

      await expect(server.initialize()).rejects.toThrow(
        `These changes need a rate limit (rateLimitedAs): ${method} /test-only/unlimited-change`
      )
      await server.stop({ timeout: 0 })
    }
  )

  test.each([
    ['RATE_LIMIT_SEARCHES_PER_MINUTE', '0'],
    ['RATE_LIMIT_SEARCHES_PER_MINUTE', '30abc'],
    ['RATE_LIMIT_CHANGES_PER_MINUTE', '1.5'],
    ['RATE_LIMIT_KEYWORDS_PER_MINUTE', '0']
  ])('refuses to start when %s is %j', async (name, value) => {
    vi.resetModules()
    vi.stubEnv(name, value)

    await expect(import('#/config.js')).rejects.toThrow(
      'must be a whole number of 1 or more'
    )
  })

  test('uses 60 searches, 30 changes and 120 keywords a minute by default', async () => {
    vi.resetModules()
    const { config } = await import('#/config.js')

    expect(config.get('rateLimit')).toEqual({
      searchesPerMinute: 60,
      changesPerMinute: 30,
      keywordsPerMinute: 120
    })
  })
})
