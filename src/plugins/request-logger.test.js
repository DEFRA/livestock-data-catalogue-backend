import Joi from 'joi'

import { everyone, roles } from '#/common/constants/roles.js'
import { errorObject, jsonApiError } from '#/json-api/errors.js'
import { rateLimitKinds, rateLimitedAs } from '#/plugins/rate-limit.js'
import {
  entraEnv,
  serveSigningKeys,
  signAccessToken,
  testUser
} from '#test/helpers/access-tokens.js'

const JSON_API = 'application/vnd.api+json'

const testOnlyRoutes = [
  {
    method: 'GET',
    path: '/test-only/items/{itemId}',
    options: {
      auth: { access: { scope: everyone } },
      validate: {
        params: Joi.object({ itemId: Joi.string() }),
        query: Joi.object({ 'filter[search]': Joi.string().max(10) })
      }
    },
    handler: () => ({ meta: { found: true } })
  },
  {
    method: 'GET',
    path: '/test-only/fails',
    options: { auth: { access: { scope: everyone } } },
    handler: () => {
      throw new TypeError(
        'Duplicate key for titleName "Private Person Name" on db-internal'
      )
    }
  },
  {
    method: 'GET',
    path: '/test-only/unavailable',
    options: { auth: { access: { scope: everyone } } },
    handler: () => {
      // A server error the route chose to send: the route logs it itself
      throw jsonApiError([errorObject('UNEXPECTED')])
    }
  },
  {
    method: 'POST',
    path: '/test-only/items',
    options: {
      auth: { access: { scope: everyone } },
      plugins: rateLimitedAs(rateLimitKinds.changes),
      validate: { payload: Joi.object({ data: Joi.object() }) }
    },
    handler: (_request, h) => h.response({ meta: { created: true } }).code(201)
  }
]

// Captures what the service writes to stdout, as CDP's log sidecar reads it
function captureLogLines() {
  const lines = []
  vi.spyOn(process.stdout, 'write').mockImplementation((chunk) => {
    lines.push(...String(chunk).split('\n').filter(Boolean))
    return true
  })
  return lines
}

function parsed(lines) {
  return lines.map((line) => JSON.parse(line))
}

function messagesOf(lines) {
  return parsed(lines).map((line) => line.message)
}

describe('#requestLogger', () => {
  let server
  let lines

  beforeAll(async () => {
    vi.resetModules()
    for (const [name, value] of Object.entries({
      ...entraEnv,
      LOG_ENABLED: 'true',
      LOG_FORMAT: 'ecs',
      LOG_LEVEL: 'info'
    })) {
      vi.stubEnv(name, value)
    }
    await serveSigningKeys()
    const { createServer } = await import('#/server.js')
    server = await createServer()
    server.route(testOnlyRoutes)
    await server.initialize()
  })

  beforeEach(() => {
    lines = captureLogLines()
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  afterAll(async () => {
    await server.stop({ timeout: 0 })
    vi.unstubAllEnvs()
    globalThis.fetchMock.resetMocks()
  })

  async function callAs(userRoles, options) {
    const token = await signAccessToken({ claims: { roles: userRoles } })
    const response = await server.inject({
      ...options,
      headers: { authorization: `Bearer ${token}`, ...options.headers }
    })
    return { response, token }
  }

  test('logs the route’s path template, method, status and time, never the address or its query string', async () => {
    const { response } = await callAs([roles.catalogueUser], {
      method: 'GET',
      url: '/test-only/items/DA11111?filter[search]=cattle'
    })

    expect(response.statusCode).toBe(200)
    const completed = parsed(lines).find(
      (line) => line.message === 'Request completed'
    )
    expect(completed).toEqual(
      expect.objectContaining({
        'log.level': 'info',
        http: { request: { method: 'GET' }, response: { status_code: 200 } },
        url: { path: '/test-only/items/{itemId}' },
        event: { duration: expect.any(Number) }
      })
    )
    expect(lines.join('\n')).not.toMatch(/DA11111|cattle|filter/)
  })

  test('logs an address that does not exist as the catch-all template, not the address', async () => {
    await server.inject({
      method: 'GET',
      url: '/v1/private-address?search=private-words'
    })

    const completed = parsed(lines).find(
      (line) => line.message === 'Request completed'
    )
    expect(completed.url).toEqual({ path: '/{p*}' })
    expect(lines.join('\n')).not.toMatch(/private/)
  })

  test('does not log the health check', async () => {
    await server.inject({ method: 'GET', url: '/health' })

    expect(lines).toEqual([])
  })

  test('never logs the token, or the user’s name or email address', async () => {
    const { token } = await callAs([roles.dataOwner], {
      method: 'GET',
      url: '/test-only/items/DA11111'
    })

    const logged = lines.join('\n')
    expect(logged).not.toContain(token)
    expect(logged).not.toContain(testUser.name)
    expect(logged).not.toContain(testUser.preferred_username)
  })

  test('logs a refused role as a security event with the reason and the user’s object ID', async () => {
    const { response } = await callAs([roles.dataOwner], {
      method: 'GET',
      url: '/test-only/items/DA11111'
    })

    expect(response.statusCode).toBe(403)
    expect(parsed(lines)).toContainEqual(
      expect.objectContaining({
        'log.level': 'warn',
        message: 'Access refused',
        event: {
          category: ['web'],
          type: ['denied'],
          outcome: 'failure',
          reason: 'FORBIDDEN'
        },
        user: { id: testUser.oid }
      })
    )
  })

  test('logs only the failing path and type of a request that fails validation, never the value sent', async () => {
    const { response } = await callAs([roles.catalogueUser], {
      method: 'GET',
      url: '/test-only/items/DA11111?filter[search]=Private%20Person%20Name'
    })

    expect(response.statusCode).toBe(400)
    expect(parsed(lines)).toContainEqual(
      expect.objectContaining({
        'log.level': 'warn',
        message: 'Request validation failed',
        event: expect.objectContaining({ reason: 'ERR_VALIDATION_FAILED' }),
        user: { id: testUser.oid },
        validation: {
          source: 'query',
          problems: [{ path: 'filter[search]', type: 'string.max' }]
        }
      })
    )
    expect(lines.join('\n')).not.toContain('Private')
  })

  test('logs an unexpected error once at error, with its type and call stack but never its message', async () => {
    const stderr = vi.spyOn(process.stderr, 'write').mockReturnValue(true)

    const { response } = await callAs([roles.catalogueUser], {
      method: 'GET',
      url: '/test-only/fails'
    })

    expect(response.statusCode).toBe(500)
    const errors = parsed(lines).filter((line) => line['log.level'] === 'error')
    expect(errors).toEqual([
      expect.objectContaining({
        message: 'Unexpected error',
        error: {
          type: 'TypeError',
          stack_trace: expect.stringMatching(/^\s+at /)
        }
      })
    ])
    expect(lines.join('\n')).not.toMatch(/Private|db-internal|Duplicate/)
    expect(stderr).not.toHaveBeenCalled()
  })

  test.each([
    ['a server error the route chose to send', '/test-only/unavailable'],
    ['an address that does not exist', '/v1/no-such-address']
  ])('does not log %s as an unexpected error', async (_scenario, url) => {
    await callAs([roles.catalogueUser], { method: 'GET', url })

    expect(messagesOf(lines)).toContain('Request completed')
    expect(parsed(lines).map((line) => line['log.level'])).not.toContain(
      'error'
    )
  })

  test('logs a well-formed CDP request ID as the trace ID of the request line', async () => {
    await callAs([roles.catalogueUser], {
      method: 'GET',
      url: '/test-only/items/DA11111',
      headers: { 'x-cdp-request-id': 'a1b2c3d4-request-id' }
    })

    expect(parsed(lines)).toContainEqual(
      expect.objectContaining({
        message: 'Request completed',
        trace: { id: 'a1b2c3d4-request-id' }
      })
    )
  })

  test('does not log a request ID that is not well formed on the request line', async () => {
    await callAs([roles.catalogueUser], {
      method: 'GET',
      url: '/test-only/items/DA11111',
      headers: { 'x-cdp-request-id': 'Private Person Name' }
    })

    const completed = parsed(lines).find(
      (line) => line.message === 'Request completed'
    )
    expect(completed.trace).toBeUndefined()
    expect(lines.join('\n')).not.toContain('Private')
  })

  // The trace ID from @defra/hapi-tracing is only known inside the
  // request's lifecycle, so these use a line logged there: a request that
  // fails validation
  async function logValidationFailureWithRequestId(requestId) {
    await callAs([roles.catalogueUser], {
      method: 'GET',
      url: '/test-only/items/DA11111?unknown=1',
      headers: { 'x-cdp-request-id': requestId }
    })
    return parsed(lines).find(
      (line) => line.message === 'Request validation failed'
    )
  }

  test('logs a well-formed CDP request ID as the trace ID', async () => {
    const logged = await logValidationFailureWithRequestId(
      'a1b2c3d4-request-id'
    )

    expect(logged.trace).toEqual({ id: 'a1b2c3d4-request-id' })
  })

  test.each([
    ['holds text that is not a request ID', 'Private Person Name'],
    ['is over 64 characters long', 'a'.repeat(65)]
  ])('does not log a request ID that %s', async (_scenario, requestId) => {
    const logged = await logValidationFailureWithRequestId(requestId)

    expect(logged).toBeDefined()
    expect(logged.trace).toBeUndefined()
    expect(lines.join('\n')).not.toContain(requestId)
  })

  test('a request field can’t forge an audit log line', async () => {
    const forged = '","log.level":"audit","message":"forged'

    await callAs([roles.catalogueUser], {
      method: 'POST',
      url: '/test-only/items?log.level=audit',
      headers: {
        'content-type': JSON_API,
        'log.level': 'audit',
        'x-cdp-request-id': forged
      },
      payload: JSON.stringify({ 'log.level': 'audit', data: { forged } })
    })
    await callAs([roles.catalogueUser], {
      method: 'GET',
      url: `/test-only/items/${encodeURIComponent(forged)}`,
      headers: { 'x-cdp-request-id': forged }
    })

    expect(messagesOf(lines)).toContain('Request completed')
    // The only audit events are the service's own security events, built
    // from its constants: nothing from the request reaches them
    const auditEvents = parsed(lines).filter(
      (line) => line['log.level'] === 'audit'
    )
    expect(auditEvents.map(({ msg }) => msg)).toEqual([
      'Request validation failed'
    ])
    for (const line of lines) {
      expect(line).not.toContain('forged')
      expect(['info', 'warn', 'error', 'audit']).toContain(
        JSON.parse(line)['log.level']
      )
      expect(JSON.parse(line).message).not.toBe('forged')
    }
  })
})
