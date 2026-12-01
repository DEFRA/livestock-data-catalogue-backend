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

/**
 * Makes every route other than `GET /health` follow JSON:API 1.1: content
 * negotiation (415 and 406), the JSON:API media type on every response, and
 * every error, including Hapi's own, as JSON:API error objects with a stable
 * code and nothing about the service's internals.
 *
 * Every response is sent with `Cache-Control: no-store`, unless its handler
 * set the header itself with `h.response(…).header('cache-control', …)`.
 * A route's `cache` option and `response.ttl()` have no effect, because Hapi
 * only applies them when no Cache-Control header is set yet.
 */
export const jsonApi = {
  plugin: {
    name: 'json-api',
    register: (server) => {
      // Before authentication, so a body in the wrong format is never read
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
  // Hapi only logs a 500's cause when the response it sends is still the
  // error, and this replaces it, so it's logged here instead
  if (isUnexpected(error)) {
    logUnexpectedError(request, error)
  }

  const { statusCode, document } = toErrorDocument(error)
  const response = h.response(document).code(statusCode)

  // Keeps headers such as WWW-Authenticate (401) and Retry-After (429)
  for (const [name, value] of Object.entries(error.output.headers)) {
    response.header(name, value)
  }

  return response.type(JSON_API_MEDIA_TYPE).header('cache-control', 'no-store')
}

// A server error a route chose to send, such as 503 DIRECTORY_UNAVAILABLE,
// carries its JSON:API errors and is logged by the route
function isUnexpected(error) {
  return (
    error.output.statusCode >= httpStatus.internalServerError &&
    !error.data?.jsonApiErrors
  )
}
