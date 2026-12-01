// Checks the service against its contract, the OpenAPI document (BD4). Route
// tests call `expectResponseToMatchOpenApi` on each response, so every
// status, media type, body and error code they see is the documented one.
import { readFile } from 'node:fs/promises'

import Ajv2020 from 'ajv/dist/2020.js'
import addFormats from 'ajv-formats'
import { parse } from 'yaml'

const DOCUMENT_FILE = new URL('../../openapi/openapi.yaml', import.meta.url)
// Only an identifier for the document's schemas: it's never fetched
const DOCUMENT_ID = 'https://livestock-data-catalogue.example.gov.uk/openapi'
const HTTP_METHODS = ['get', 'put', 'post', 'patch', 'delete']
// The OpenAPI document's own top-level keys, and our extension on schema
// members, which aren't JSON Schema keywords
const NON_SCHEMA_KEYWORDS = [
  'openapi',
  'info',
  'servers',
  'security',
  'tags',
  'paths',
  'components',
  'x-material'
]

let contract

/**
 * The OpenAPI document and a JSON Schema 2020-12 validator for its schemas,
 * loaded once.
 */
export function loadOpenApiContract() {
  contract ??= readFile(DOCUMENT_FILE, 'utf8').then((text) => {
    const document = parse(text)
    // Strict, so a schema keyword Ajv doesn't know is an error, not ignored.
    // Patterns use the "u" flag, so `\p{…}` Unicode classes work.
    const ajv = new Ajv2020({
      allErrors: true,
      strict: true,
      allowUnionTypes: true
    })
    addFormats(ajv)
    ajv.addVocabulary(NON_SCHEMA_KEYWORDS)
    ajv.addSchema(document, DOCUMENT_ID)
    return { document, ajv }
  })
  return contract
}

/**
 * Every operation in the document, as Hapi names its routes.
 * @returns {Promise<{ method: string, path: string, operationId: string, operation: object }[]>}
 */
export async function documentedOperations() {
  const { document } = await loadOpenApiContract()

  return Object.entries(document.paths).flatMap(([path, pathItem]) =>
    HTTP_METHODS.filter((method) => pathItem[method]).map((method) => ({
      method,
      path,
      operationId: pathItem[method].operationId,
      operation: pathItem[method]
    }))
  )
}

/**
 * The documented response for an operation and status, with the JSON
 * pointer to each media type's schema, following `$ref`s.
 */
export async function documentedResponse({ method, path, status }) {
  const { document } = await loadOpenApiContract()
  const operationPointer = `/paths/${escapePointer(path)}/${method.toLowerCase()}`
  const operation = resolvePointer(document, operationPointer)

  if (!operation) {
    throw new Error(`${method.toUpperCase()} ${path} is not in the document`)
  }

  let pointer = `${operationPointer}/responses/${status}`
  let response = resolvePointer(document, pointer)

  while (response?.$ref) {
    pointer = response.$ref.slice(1)
    response = resolvePointer(document, pointer)
  }

  return response && { response, pointer }
}

/**
 * Checks a `server.inject` response against the document: its status is
 * documented for the operation, its media type is one the status documents,
 * its body matches that media type's schema, and every error code is one
 * the response lists in `x-error-codes`. A status documented with no body,
 * such as 204, must have none.
 * @param {import('@hapi/shot').ResponseObject} response
 * @param {{ method: string, path: string }} operation The route's method and path template
 */
export async function expectResponseToMatchOpenApi(response, { method, path }) {
  const { ajv } = await loadOpenApiContract()
  const name = `${method.toUpperCase()} ${path}`
  const documented = await documentedResponse({
    method,
    path,
    status: response.statusCode
  })

  if (!documented) {
    throw new Error(`${name} does not document status ${response.statusCode}`)
  }

  // A response documented with no body, such as 204
  if (!documented.response.content) {
    if (response.payload !== '') {
      throw new Error(
        `${name} ${response.statusCode} documents no body, but one was sent`
      )
    }
    return
  }

  const mediaType = response.headers['content-type']?.split(';')[0]
  const content = documented.response.content?.[mediaType]

  if (!content) {
    throw new Error(
      `${name} does not document ${mediaType} for status ${response.statusCode}`
    )
  }

  const body = JSON.parse(response.payload)
  const validate = await schemaValidator(
    `${documented.pointer}/content/${escapePointer(mediaType)}/schema`
  )

  if (!validate(body)) {
    throw new Error(
      `${name} ${response.statusCode} does not match its schema: ${ajv.errorsText(validate.errors)}`
    )
  }

  const documentedCodes = documented.response['x-error-codes']
  for (const error of body.errors ?? []) {
    if (documentedCodes && !documentedCodes.includes(error.code)) {
      throw new Error(
        `${name} ${response.statusCode} sent ${error.code}, which it does not document`
      )
    }
  }
}

/**
 * Checks an error response that belongs to no operation, such as 404 for an
 * address that doesn't exist, against one of the document's shared
 * responses, such as `NotFound`.
 * @param {import('@hapi/shot').ResponseObject} response
 * @param {string} responseName The name under `components.responses`
 */
export async function expectErrorToMatchOpenApi(response, responseName) {
  const { document, ajv } = await loadOpenApiContract()
  const pointer = `/components/responses/${responseName}`
  const documented = resolvePointer(document, pointer)
  const mediaType = response.headers['content-type']?.split(';')[0]

  if (!documented?.content?.[mediaType]) {
    throw new Error(`${responseName} does not document ${mediaType}`)
  }

  const body = JSON.parse(response.payload)
  const validate = await schemaValidator(
    `${pointer}/content/${escapePointer(mediaType)}/schema`
  )

  if (!validate(body)) {
    throw new Error(
      `${responseName} does not match its schema: ${ajv.errorsText(validate.errors)}`
    )
  }

  const documentedCodes = documented['x-error-codes'] ?? []
  const undocumented = (body.errors ?? [])
    .map((error) => error.code)
    .filter((code) => code !== undefined && !documentedCodes.includes(code))

  if (undocumented.length > 0) {
    throw new Error(`${responseName} does not list ${undocumented.join(', ')}`)
  }
}

/**
 * A validator for the schema at a JSON pointer in the document.
 * @param {string} pointer
 */
export async function schemaValidator(pointer) {
  const { ajv } = await loadOpenApiContract()
  // A URI fragment: each JSON pointer segment is also percent-encoded
  const fragment = pointer.split('/').map(encodeURIComponent).join('/')
  return ajv.getSchema(`${DOCUMENT_ID}#${fragment}`)
}

function resolvePointer(document, pointer) {
  return pointer
    .split('/')
    .slice(1)
    .map(unescapePointer)
    .reduce((node, key) => node?.[key], document)
}

// RFC 6901: "~" is written "~0" and "/" is written "~1"
function escapePointer(name) {
  return name.replaceAll('~', '~0').replaceAll('/', '~1')
}

function unescapePointer(name) {
  return name.replaceAll('~1', '/').replaceAll('~0', '~')
}
