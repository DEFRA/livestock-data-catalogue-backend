import Boom from '@hapi/boom'

import { httpStatus } from '#/common/constants/http-status.js'
import { ERRORS } from '#/json-api/error-catalogue.js'

// The code for an error that didn't say which one it is: Hapi's own errors,
// such as 404 for an unknown address or 413 for a large body, and Boom errors
// thrown without a code. Hapi answers a method an address doesn't support
// with 404, so a 405 means the same. Any other client error is reported as a
// malformed request, and any server error as unexpected, so no undocumented
// code is ever sent.
const CODE_FOR_STATUS = new Map([
  [httpStatus.badRequest, 'INVALID_DOCUMENT'],
  [httpStatus.forbidden, 'FORBIDDEN'],
  [httpStatus.notFound, 'NOT_FOUND'],
  [httpStatus.methodNotAllowed, 'NOT_FOUND'],
  [httpStatus.notAcceptable, 'NOT_ACCEPTABLE'],
  [httpStatus.contentTooLarge, 'TOO_LARGE'],
  [httpStatus.unsupportedMediaType, 'UNSUPPORTED_MEDIA_TYPE'],
  [httpStatus.tooManyRequests, 'TOO_MANY_REQUESTS']
])

// RFC 6750: a refused token gets no reason, so the 401 body has no code
const UNAUTHORIZED_ERROR = Object.freeze({
  status: '401',
  title: 'Unauthorized'
})

// The codes JSON:API answers with another status in some places:
// IDENTIFIER_IS_GENERATED is 403 for an `id` sent on create, and 409 for
// a change whose `id` isn't the address's (rules, section 5.3)
const OTHER_STATUSES = Object.freeze({
  IDENTIFIER_IS_GENERATED: [httpStatus.conflict]
})

/**
 * Builds a JSON:API error object for one of the service's error codes.
 * @param {keyof typeof ERRORS} code
 * @param {{ detail?: string, source?: { pointer: string } | { parameter: string }, meta?: object, status?: number }} [options]
 *   `status` only where the code's other status applies
 */
export function errorObject(code, { detail, source, meta, status } = {}) {
  const error = ERRORS[code]

  if (!error) {
    throw new Error(`Unknown error code: ${code}`)
  }
  if (status !== undefined && !OTHER_STATUSES[code]?.includes(status)) {
    throw new Error(`${code} is never answered with ${status}`)
  }

  return {
    status: String(status ?? error.status),
    code,
    title: error.title,
    detail: detail ?? error.detail,
    ...(source && { source }),
    ...(meta && { meta })
  }
}

/**
 * Builds an error a route can throw to answer with these JSON:API error
 * objects. The response's status is the first error's.
 * @param {ReturnType<typeof errorObject>[]} errors
 * @param {{ headers?: Record<string, string> }} [options]
 */
export function jsonApiError(errors, { headers = {} } = {}) {
  const error = new Boom.Boom('JSON:API error', {
    statusCode: Number(errors[0].status),
    data: { jsonApiErrors: errors }
  })
  Object.assign(error.output.headers, headers)
  return error
}

/**
 * Turns any Boom error into its JSON:API status and error document.
 * @param {Boom.Boom} error
 * @returns {{ statusCode: number, document: { errors: object[] } }}
 */
export function toErrorDocument(error) {
  const errors = error.data?.jsonApiErrors

  if (errors) {
    return { statusCode: error.output.statusCode, document: { errors } }
  }

  const status = error.output.statusCode

  if (status === httpStatus.unauthorised) {
    return {
      statusCode: httpStatus.unauthorised,
      document: { errors: [UNAUTHORIZED_ERROR] }
    }
  }

  const fallbackCode =
    status >= httpStatus.internalServerError ? 'UNEXPECTED' : 'INVALID_DOCUMENT'
  const errorForStatus = errorObject(
    CODE_FOR_STATUS.get(status) ?? fallbackCode
  )

  return {
    statusCode: Number(errorForStatus.status),
    document: { errors: [errorForStatus] }
  }
}
