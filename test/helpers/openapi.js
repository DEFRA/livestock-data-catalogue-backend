import { readFile } from 'node:fs/promises'

import Ajv2020 from 'ajv/dist/2020.js'
import addFormats from 'ajv-formats'
import { parse } from 'yaml'

const DOCUMENT_FILE = new URL('../../openapi/openapi.yaml', import.meta.url)
const DOCUMENT_ID = 'https://livestock-data-catalogue.example.gov.uk/openapi'
const HTTP_METHODS = ['get', 'put', 'post', 'patch', 'delete']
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

export function loadOpenApiContract() {
  contract ??= readFile(DOCUMENT_FILE, 'utf8').then((text) => {
    const document = parse(text)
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

export async function schemaValidator(pointer) {
  const { ajv } = await loadOpenApiContract()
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

function escapePointer(name) {
  return name.replaceAll('~', '~0').replaceAll('/', '~1')
}

function unescapePointer(name) {
  return name.replaceAll('~1', '/').replaceAll('~0', '~')
}
