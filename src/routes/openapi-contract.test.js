import { catalogueRoles } from '#/common/constants/roles.js'
import {
  documentedOperations,
  documentedResponse,
  expectResponseToMatchOpenApi,
  loadOpenApiContract,
  schemaValidator
} from '#test/helpers/openapi.js'

function nameOf({ method, path }) {
  return `${method.toUpperCase()} ${path}`
}

describe('#OpenAPI contract', () => {
  let server
  let routes
  let operations

  beforeAll(async () => {
    const { createServer } = await import('#/server.js')
    server = await createServer()
    await server.initialize()
    routes = server.table()
    operations = await documentedOperations()
  })

  afterAll(async () => {
    await server.stop({ timeout: 0 })
  })

  test('every route the service registers is in the OpenAPI document', () => {
    const documented = new Set(operations.map(nameOf))

    const undocumented = routes
      .map(nameOf)
      .filter((route) => !documented.has(route))

    expect(undocumented).toEqual([])
  })

  test('every documented operation is registered', () => {
    const registered = new Set(routes.map(nameOf))

    const missing = operations
      .filter((operation) => !registered.has(nameOf(operation)))
      .map(({ operationId }) => operationId)

    expect(missing).toEqual([])
  })

  test('every route admits exactly the catalogue roles its operation lists', () => {
    const operationsByName = new Map(
      operations.map((operation) => [nameOf(operation), operation.operation])
    )

    for (const route of routes) {
      const operation = operationsByName.get(nameOf(route))
      const auth = server.auth.lookup(route)
      const admitted = auth
        ? auth.access.flatMap(({ scope }) => scope.selection ?? [])
        : []
      const documentedRoles =
        operation['x-route-roles'] ?? operation['x-roles'] ?? []

      expect(new Set(admitted), nameOf(route)).toEqual(new Set(documentedRoles))
      expect(admitted.every((role) => catalogueRoles.includes(role))).toBe(true)
    }
  })

  test('every response schema in the document compiles, so route tests can check against it', async () => {
    const { document } = await loadOpenApiContract()
    const uncompiled = []

    for (const operation of operations) {
      for (const status of Object.keys(operation.operation.responses)) {
        const { response, pointer } = await documentedResponse({
          ...operation,
          status
        })

        for (const mediaType of Object.keys(response.content ?? {})) {
          const schemaPointer = `${pointer}/content/${mediaType.replaceAll('/', '~1')}/schema`
          if (!(await schemaValidator(schemaPointer))) {
            uncompiled.push(`${nameOf(operation)} ${status} ${mediaType}`)
          }
        }
      }
    }

    expect(document.openapi).toBe('3.1.0')
    expect(uncompiled).toEqual([])
  })

  describe('the response checker', () => {
    const deleteDataAsset = {
      method: 'DELETE',
      path: '/v1/data-assets/{dataAssetIdentifier}'
    }

    test('accepts an empty response for a status documented with no body, such as 204', async () => {
      await expect(
        expectResponseToMatchOpenApi(
          { statusCode: 204, headers: {}, payload: '' },
          deleteDataAsset
        )
      ).resolves.toBeUndefined()
    })

    test('refuses a body for a status documented with none', async () => {
      await expect(
        expectResponseToMatchOpenApi(
          { statusCode: 204, headers: {}, payload: '{}' },
          deleteDataAsset
        )
      ).rejects.toThrow('documents no body, but one was sent')
    })

    test('refuses a status the operation does not document', async () => {
      await expect(
        expectResponseToMatchOpenApi(
          { statusCode: 418, headers: {}, payload: '' },
          deleteDataAsset
        )
      ).rejects.toThrow('does not document status 418')
    })

    test('refuses an error code the response does not list', async () => {
      const body = {
        errors: [{ status: '403', code: 'READ_ONLY', title: 'Read only' }]
      }

      await expect(
        expectResponseToMatchOpenApi(
          {
            statusCode: 403,
            headers: { 'content-type': 'application/vnd.api+json' },
            payload: JSON.stringify(body)
          },
          { method: 'GET', path: '/v1/me' }
        )
      ).rejects.toThrow('sent READ_ONLY, which it does not document')
    })
  })
})
