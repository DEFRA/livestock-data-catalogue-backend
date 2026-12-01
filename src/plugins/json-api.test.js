import Boom from '@hapi/boom'
import Joi from 'joi'

import { errorObject, jsonApiError } from '#/json-api/errors.js'
import { expectErrorToMatchOpenApi } from '#test/helpers/openapi.js'

const JSON_API = 'application/vnd.api+json'

// These routes test the plugin alone, so they don't need a token. The real
// routes always need one (see the start-up checks).
const testOnlyRoutes = [
  {
    method: 'GET',
    path: '/test-only/resource',
    options: { auth: false },
    handler: () => ({ meta: { found: true } })
  },
  {
    method: 'GET',
    path: '/test-only/with-page-size',
    options: {
      auth: false,
      validate: {
        query: Joi.object({
          'page[size]': Joi.number().integer().min(1).max(100)
        })
      }
    },
    handler: () => ({ meta: { found: true } })
  },
  {
    method: 'GET',
    path: '/test-only/items/{itemId}',
    options: {
      auth: false,
      validate: { params: Joi.object({ itemId: Joi.string().uuid() }) }
    },
    handler: () => ({ meta: { found: true } })
  },
  {
    method: 'POST',
    path: '/test-only/documents',
    options: {
      auth: false,
      validate: {
        payload: Joi.object({
          data: Joi.object({
            type: Joi.string().valid('documents').required(),
            attributes: Joi.object({
              titleName: Joi.string().max(10),
              tags: Joi.array().items(Joi.string()).max(2)
            })
          }).required()
        })
      }
    },
    handler: (_request, h) => h.response({ meta: { created: true } }).code(201)
  },
  {
    method: 'DELETE',
    path: '/test-only/documents',
    options: { auth: false },
    handler: (_request, h) => h.response().code(204)
  },
  {
    method: 'GET',
    path: '/test-only/reference-list',
    options: { auth: false },
    handler: (_request, h) =>
      h.response({ data: [] }).header('cache-control', 'public, max-age=300')
  },
  {
    method: 'GET',
    path: '/test-only/protected',
    handler: () => ({ meta: { found: true } })
  },
  {
    method: 'GET',
    path: '/test-only/fails',
    options: { auth: false },
    handler: () => {
      throw new Error('Connection to db-internal.example.gov.uk:27017 lost')
    }
  },
  {
    method: 'GET',
    path: '/test-only/throws/{status}',
    options: { auth: false },
    handler: (request) => {
      throw new Boom.Boom('Internal reason that must not be sent', {
        statusCode: Number(request.params.status)
      })
    }
  },
  {
    method: 'GET',
    path: '/test-only/too-many',
    options: { auth: false },
    handler: () => {
      throw jsonApiError([errorObject('TOO_MANY_REQUESTS')], {
        headers: { 'Retry-After': '30' }
      })
    }
  }
]

function errorsOf(response) {
  return JSON.parse(response.payload).errors
}

// The OpenAPI document's shared response for each error the plugin sends
const DOCUMENTED_RESPONSE_FOR_CODE = {
  INVALID_DOCUMENT: 'InvalidRecordDocument',
  FORBIDDEN: 'Forbidden',
  NOT_FOUND: 'NotFound',
  NOT_ACCEPTABLE: 'NotAcceptable',
  TOO_LARGE: 'ContentTooLarge',
  UNSUPPORTED_MEDIA_TYPE: 'UnsupportedMediaType',
  TOO_MANY_REQUESTS: 'TooManyRequests',
  UNEXPECTED: 'InternalServerError'
}

async function expectJsonApiError(response, status, code) {
  expect(response.statusCode).toBe(status)
  expect(response.headers['content-type']).toBe(JSON_API)
  expect(response.headers['cache-control']).toBe('no-store')
  expect(errorsOf(response)).toEqual([
    expect.objectContaining({ status: String(status), code })
  ])
  await expectErrorToMatchOpenApi(response, DOCUMENTED_RESPONSE_FOR_CODE[code])
}

function postDocument(server, { headers = {}, payload } = {}) {
  return server.inject({
    method: 'POST',
    url: '/test-only/documents',
    headers: { 'content-type': JSON_API, ...headers },
    payload:
      payload === undefined
        ? JSON.stringify({ data: { type: 'documents' } })
        : payload
  })
}

describe('#jsonApi', () => {
  let server

  beforeAll(async () => {
    const { createServer } = await import('#/server.js')
    server = await createServer()
    server.route(testOnlyRoutes)
  })

  afterAll(async () => {
    await server.stop({ timeout: 0 })
  })

  describe('request bodies must be sent as JSON:API', () => {
    test('accepts a body sent as application/vnd.api+json', async () => {
      const response = await postDocument(server)

      expect(response.statusCode).toBe(201)
    })

    test.each([
      ['in capital letters', 'Application/Vnd.Api+Json'],
      ['with a profile', `${JSON_API}; profile="https://example.gov.uk/p"`]
    ])('accepts the JSON:API media type %s', async (_scenario, type) => {
      const response = await postDocument(server, {
        headers: { 'content-type': type }
      })

      expect(response.statusCode).toBe(201)
    })

    test.each([
      ['plain JSON', 'application/json'],
      ['a form', 'application/x-www-form-urlencoded'],
      ['text', 'text/plain'],
      ['JSON:API with a charset', `${JSON_API}; charset=utf-8`],
      [
        'JSON:API with an extension',
        `${JSON_API}; ext="https://example.gov.uk/ext"`
      ]
    ])('refuses a body sent as %s', async (_scenario, type) => {
      const response = await postDocument(server, {
        headers: { 'content-type': type }
      })

      await expectJsonApiError(response, 415, 'UNSUPPORTED_MEDIA_TYPE')
    })

    test('refuses a body sent with no Content-Type', async () => {
      const response = await server.inject({
        method: 'POST',
        url: '/test-only/documents',
        payload: Buffer.from('{"data":{"type":"documents"}}')
      })

      await expectJsonApiError(response, 415, 'UNSUPPORTED_MEDIA_TYPE')
    })

    test('lets a request with no body leave out the Content-Type', async () => {
      const response = await server.inject({
        method: 'DELETE',
        url: '/test-only/documents'
      })

      expect(response.statusCode).toBe(204)
      expect(response.headers['cache-control']).toBe('no-store')
    })
  })

  describe('responses must be acceptable to the client', () => {
    test.each([
      ['no Accept header', undefined],
      ['JSON:API', JSON_API],
      ['any media type', '*/*'],
      ['any application media type', 'application/*'],
      [
        'JSON:API with a profile',
        `${JSON_API}; profile="https://example.gov.uk/p"`
      ],
      ['JSON:API with a weight', `${JSON_API}; q=0.5`],
      [
        'one JSON:API instance with no parameters among others',
        `${JSON_API}; ext="https://example.gov.uk/ext", ${JSON_API}`
      ],
      ['HTML or JSON:API', `text/html, ${JSON_API}`]
    ])('answers a request that accepts %s', async (_scenario, accept) => {
      const response = await server.inject({
        method: 'GET',
        url: '/test-only/resource',
        headers: accept ? { accept } : {}
      })

      expect(response.statusCode).toBe(200)
      expect(response.headers['content-type']).toBe(JSON_API)
    })

    test.each([
      ['only plain JSON', 'application/json'],
      ['only HTML', 'text/html'],
      ['JSON:API only with a charset', `${JSON_API}; charset=utf-8`],
      [
        'JSON:API only with an extension',
        `${JSON_API}; ext="https://example.gov.uk/ext"`
      ],
      ['JSON:API with a weight of 0', `${JSON_API}; q=0`]
    ])('refuses a request that accepts %s', async (_scenario, accept) => {
      const response = await server.inject({
        method: 'GET',
        url: '/test-only/resource',
        headers: { accept }
      })

      await expectJsonApiError(response, 406, 'NOT_ACCEPTABLE')
    })
  })

  describe('every response', () => {
    test('is sent as JSON:API with Cache-Control: no-store', async () => {
      const response = await server.inject({
        method: 'GET',
        url: '/test-only/resource'
      })

      expect(response.headers['content-type']).toBe(JSON_API)
      expect(response.headers['cache-control']).toBe('no-store')
      expect(JSON.parse(response.payload)).toEqual({ meta: { found: true } })
    })

    test('keeps a Cache-Control header its route sets', async () => {
      const response = await server.inject({
        method: 'GET',
        url: '/test-only/reference-list'
      })

      expect(response.headers['cache-control']).toBe('public, max-age=300')
    })

    test('keeps the health check as plain JSON for CDP, with Cache-Control: no-store', async () => {
      const response = await server.inject({
        method: 'GET',
        url: '/health',
        headers: { accept: 'application/json' }
      })

      expect(response.statusCode).toBe(200)
      expect(response.headers['content-type']).toBe(
        'application/json; charset=utf-8'
      )
      expect(response.headers['cache-control']).toBe('no-store')
    })
  })

  describe('errors are JSON:API error objects with no internals', () => {
    test('answers an unknown address with 404 NOT_FOUND', async () => {
      const response = await server.inject({
        method: 'GET',
        url: '/v1/no-such-address'
      })

      await expectJsonApiError(response, 404, 'NOT_FOUND')
      expect(errorsOf(response)).toEqual([
        {
          status: '404',
          code: 'NOT_FOUND',
          title: 'Not found',
          detail: 'The resource does not exist'
        }
      ])
    })

    test('answers a method the address does not support with 404 NOT_FOUND', async () => {
      const response = await server.inject({ method: 'PUT', url: '/health' })

      await expectJsonApiError(response, 404, 'NOT_FOUND')
    })

    test('answers a request with no token with a 401 that gives no reason', async () => {
      const response = await server.inject({
        method: 'GET',
        url: '/test-only/protected'
      })

      expect(response.statusCode).toBe(401)
      expect(response.headers['www-authenticate']).toBe('Bearer')
      expect(response.headers['content-type']).toBe(JSON_API)
      expect(errorsOf(response)).toEqual([
        { status: '401', title: 'Unauthorized' }
      ])
      await expectErrorToMatchOpenApi(response, 'Unauthorized')
    })

    test('answers an unexpected error with 500 UNEXPECTED and nothing about the cause', async () => {
      const response = await server.inject({
        method: 'GET',
        url: '/test-only/fails'
      })

      await expectJsonApiError(response, 500, 'UNEXPECTED')
      expect(response.payload).not.toContain('db-internal')
      expect(response.payload).not.toContain('stack')
    })

    test.each([
      [403, 403, 'FORBIDDEN'],
      [404, 404, 'NOT_FOUND'],
      [405, 404, 'NOT_FOUND'],
      [413, 413, 'TOO_LARGE'],
      [418, 400, 'INVALID_DOCUMENT'],
      [502, 500, 'UNEXPECTED']
    ])(
      'answers an error with status %i as %i %s, without its message',
      async (thrownStatus, status, code) => {
        const response = await server.inject({
          method: 'GET',
          url: `/test-only/throws/${thrownStatus}`
        })

        await expectJsonApiError(response, status, code)
        expect(response.payload).not.toContain('Internal reason')
      }
    )

    test('keeps the headers and errors a route gives, such as Retry-After', async () => {
      const response = await server.inject({
        method: 'GET',
        url: '/test-only/too-many'
      })

      await expectJsonApiError(response, 429, 'TOO_MANY_REQUESTS')
      expect(response.headers['retry-after']).toBe('30')
    })

    test.each([
      ['is not JSON', '{"data": '],
      ['tries to set an object prototype', '{"__proto__": {"admin": true}}']
    ])(
      'answers a body that %s with 400 INVALID_DOCUMENT',
      async (_scenario, payload) => {
        const response = await postDocument(server, { payload })

        await expectJsonApiError(response, 400, 'INVALID_DOCUMENT')
        expect(response.payload).not.toContain('JSON format')
      }
    )
  })

  describe('query parameters', () => {
    test('refuses a nested query parameter as one flat parameter, filter[a][b]=x', async () => {
      const response = await server.inject({
        method: 'GET',
        url: '/test-only/resource?filter[a][b]=x'
      })

      expect(response.statusCode).toBe(400)
      expect(errorsOf(response)).toEqual([
        {
          status: '400',
          code: 'INVALID_QUERY_PARAMETER',
          title: 'Invalid query parameter',
          detail: 'The query parameter is not supported',
          source: { parameter: 'filter[a][b]' }
        }
      ])
      await expectErrorToMatchOpenApi(response, 'InvalidQueryParameter')
    })

    test('reports each unsupported query parameter once', async () => {
      const response = await server.inject({
        method: 'GET',
        url: '/test-only/resource?fields[dataAssets]=titleName&sort=x&sort=y'
      })

      expect(errorsOf(response).map((error) => error.source)).toEqual([
        { parameter: 'fields[dataAssets]' },
        { parameter: 'sort' }
      ])
    })

    test('refuses a query parameter value that is not valid, without sending it back', async () => {
      const response = await server.inject({
        method: 'GET',
        url: '/test-only/with-page-size?page[size]=100000'
      })

      expect(response.statusCode).toBe(400)
      expect(errorsOf(response)).toEqual([
        {
          status: '400',
          code: 'INVALID_QUERY_PARAMETER',
          title: 'Invalid query parameter',
          detail: "The query parameter's value is not valid",
          source: { parameter: 'page[size]' }
        }
      ])
      expect(response.payload).not.toContain('100000')
    })

    test.each([
      ['is over 100 characters long', 'p'.repeat(101)],
      ['holds a control character', 'line%0Abreak']
    ])(
      'does not send back a query parameter name that %s',
      async (_scenario, name) => {
        const response = await server.inject({
          method: 'GET',
          url: `/test-only/resource?${name}=1`
        })

        expect(response.statusCode).toBe(400)
        expect(errorsOf(response)).toEqual([
          expect.not.objectContaining({ source: expect.anything() })
        ])
      }
    )

    test('reports at most 50 problems in one request', async () => {
      const query = Array.from({ length: 60 }, (_, index) => `p${index}=1`)

      const response = await server.inject({
        method: 'GET',
        url: `/test-only/resource?${query.join('&')}`
      })

      expect(response.statusCode).toBe(400)
      expect(errorsOf(response)).toHaveLength(50)
    })
  })

  describe('path parameters', () => {
    test('answers a path parameter in the wrong format with 404 NOT_FOUND, the same as an unknown one', async () => {
      const response = await server.inject({
        method: 'GET',
        url: '/test-only/items/not-a-uuid'
      })

      await expectJsonApiError(response, 404, 'NOT_FOUND')
    })
  })

  describe('request bodies', () => {
    test('reports every problem in the body at once, pointing at each member', async () => {
      const response = await postDocument(server, {
        payload: JSON.stringify({
          data: {
            attributes: {
              titleName: 'A title that is too long',
              colour: 'green'
            }
          }
        })
      })

      expect(response.statusCode).toBe(400)
      expect(errorsOf(response)).toEqual([
        expect.objectContaining({
          code: 'REQUIRED',
          source: { pointer: '/data/type' }
        }),
        expect.objectContaining({
          code: 'TOO_LONG',
          source: { pointer: '/data/attributes/titleName' }
        }),
        expect.objectContaining({
          code: 'UNKNOWN_MEMBER',
          source: { pointer: '/data/attributes/colour' }
        })
      ])
      expect(response.payload).not.toContain('A title that is too long')
      expect(response.payload).not.toContain('green')
      await expectErrorToMatchOpenApi(response, 'InvalidRecordDocument')
    })

    test('refuses a list with too many items with 400 TOO_MANY_ITEMS', async () => {
      const response = await postDocument(server, {
        payload: JSON.stringify({
          data: { type: 'documents', attributes: { tags: ['a', 'b', 'c'] } }
        })
      })

      expect(errorsOf(response)).toEqual([
        expect.objectContaining({
          code: 'TOO_MANY_ITEMS',
          source: { pointer: '/data/attributes/tags' }
        })
      ])
    })

    test('refuses a value of the wrong type with 400 INVALID_FORMAT', async () => {
      const response = await postDocument(server, {
        payload: JSON.stringify({ data: { type: 42 } })
      })

      expect(errorsOf(response)).toEqual([
        expect.objectContaining({
          code: 'INVALID_FORMAT',
          source: { pointer: '/data/type' }
        })
      ])
      expect(errorsOf(response)[0].detail).not.toContain('42')
    })

    test('refuses a request with no body as an invalid document', async () => {
      const response = await server.inject({
        method: 'POST',
        url: '/test-only/documents',
        headers: { 'content-type': JSON_API }
      })

      await expectJsonApiError(response, 400, 'INVALID_DOCUMENT')
    })

    test('escapes "~" and "/" in a member name it points at', async () => {
      const response = await postDocument(server, {
        payload: JSON.stringify({
          data: { type: 'documents', attributes: { 'a/b~c': 1 } }
        })
      })

      expect(errorsOf(response)[0].source).toEqual({
        pointer: '/data/attributes/a~1b~0c'
      })
    })
  })
})
