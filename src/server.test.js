const JSON_API = 'application/vnd.api+json'
const SIXTY_FOUR_KB = 64 * 1024

// Tests the server's own settings, so most routes don't need a token
const testOnlyRoutes = [
  {
    method: 'GET',
    path: '/test-only/protected',
    handler: () => ({ meta: { found: true } })
  },
  {
    method: 'POST',
    path: '/test-only/documents',
    options: { auth: false },
    handler: (_request, h) => h.response({ meta: { created: true } }).code(201)
  }
]

function documentOfSize(bytes) {
  const wrapper = '{"meta":{"text":""}}'
  return `{"meta":{"text":"${'x'.repeat(bytes - wrapper.length)}"}}`
}

describe('#server', () => {
  let server

  beforeAll(async () => {
    const { createServer } = await import('#/server.js')
    server = await createServer()
    server.route(testOnlyRoutes)
  })

  afterAll(async () => {
    await server.stop({ timeout: 0 })
  })

  describe('security headers', () => {
    test.each([
      ['the health check', '/health', 200],
      ['an address that does not exist', '/v1/no-such-address', 404],
      ['a request with no token', '/test-only/protected', 401]
    ])('are sent on %s', async (_scenario, url, status) => {
      const response = await server.inject({ method: 'GET', url })

      expect(response.statusCode).toBe(status)
      expect(response.headers).toEqual(
        expect.objectContaining({
          'strict-transport-security': 'max-age=31536000; includeSubDomains',
          'x-content-type-options': 'nosniff',
          'x-frame-options': 'DENY',
          'x-xss-protection': '0',
          'content-security-policy':
            "default-src 'none'; frame-ancestors 'none'",
          'cache-control': 'no-store'
        })
      )
    })

    test('reveal no software or version', async () => {
      const response = await server.inject({ method: 'GET', url: '/health' })

      expect(response.headers).not.toHaveProperty('server')
      expect(response.headers).not.toHaveProperty('x-powered-by')
    })

    test('include no CORS headers, so browsers can not call the API', async () => {
      const response = await server.inject({
        method: 'GET',
        url: '/health',
        headers: { origin: 'https://example.gov.uk' }
      })

      expect(Object.keys(response.headers)).not.toContainEqual(
        expect.stringMatching(/^access-control-/)
      )
    })
  })

  describe('request body size', () => {
    test('accepts a body of 64 KB', async () => {
      const response = await server.inject({
        method: 'POST',
        url: '/test-only/documents',
        headers: { 'content-type': JSON_API },
        payload: documentOfSize(SIXTY_FOUR_KB)
      })

      expect(response.statusCode).toBe(201)
    })

    test('refuses a body over 64 KB with 413 TOO_LARGE', async () => {
      const response = await server.inject({
        method: 'POST',
        url: '/test-only/documents',
        headers: { 'content-type': JSON_API },
        payload: documentOfSize(SIXTY_FOUR_KB + 1)
      })

      expect(response.statusCode).toBe(413)
      expect(JSON.parse(response.payload).errors).toEqual([
        {
          status: '413',
          code: 'TOO_LARGE',
          title: 'Content too large',
          detail: 'The request body must be 64 KB or smaller'
        }
      ])
    })
  })
})
