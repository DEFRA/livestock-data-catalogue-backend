import Joi from 'joi'

import { everyone, roles } from '#/common/constants/roles.js'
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
    method: 'POST',
    path: '/test-only/items',
    options: {
      auth: { access: { scope: everyone } },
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
    for (const line of lines) {
      expect(line).not.toContain('"log.level":"audit"')
      expect(['info', 'warn', 'error']).toContain(JSON.parse(line)['log.level'])
      expect(JSON.parse(line).message).not.toBe('forged')
    }
  })
})
