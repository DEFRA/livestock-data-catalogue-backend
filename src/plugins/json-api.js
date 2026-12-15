import { httpStatus } from '#/common/constants/http-status.js'
import { logUnexpectedError } from '#/common/helpers/logging/unexpected-error.js'
import {
  errorObject,
  jsonApiError,
  toErrorDocument
} from '#/json-api/errors.js'
import {
  JSON_API_MEDIA_TYPE,
  acceptsJsonApi,
  isJsonApiContentType
} from '#/json-api/media-type.js'
import { answersPlainJson } from '#/json-api/plain-json-route.js'

export const jsonApi = {
  plugin: {
    name: 'json-api',
    register: (server) => {
      server.ext('onPreAuth', negotiateContent)
      server.ext('onPreResponse', toJsonApiResponse)
    }
  }
}

function servesJsonApi(request) {
  return !answersPlainJson(request.route)
}

function negotiateContent(request, h) {
  if (!servesJsonApi(request)) {
    return h.continue
  }

  if (
    hasBody(request) &&
    !isJsonApiContentType(request.headers['content-type'])
  ) {
    throw jsonApiError([errorObject('UNSUPPORTED_MEDIA_TYPE')])
  }

  if (!acceptsJsonApi(request.headers.accept)) {
    throw jsonApiError([errorObject('NOT_ACCEPTABLE')])
  }

  return h.continue
}

function hasBody(request) {
  const contentLength = request.headers['content-length']
  return (
    (contentLength !== undefined && contentLength !== '0') ||
    request.headers['transfer-encoding'] !== undefined
  )
}

function toJsonApiResponse(request, h) {
  const response = request.response

  if (response.isBoom) {
    return errorResponse(request, h, response)
  }

  if (!response.headers['cache-control']) {
    response.header('cache-control', 'no-store')
  }

  if (servesJsonApi(request) && response.source !== null) {
    response.type(JSON_API_MEDIA_TYPE)
  }

  return h.continue
}

function errorResponse(request, h, error) {
  if (isUnexpected(error)) {
    logUnexpectedError(request, error)
  }

  const { statusCode, document } = toErrorDocument(error)
  const response = h.response(document).code(statusCode)

  for (const [name, value] of Object.entries(error.output.headers)) {
    response.header(name, value)
  }

  return response.type(JSON_API_MEDIA_TYPE).header('cache-control', 'no-store')
}

function isUnexpected(error) {
  return (
    error.output.statusCode >= httpStatus.internalServerError &&
    !error.data?.jsonApiErrors
  )
}
