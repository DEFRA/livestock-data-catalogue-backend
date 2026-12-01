import Boom from '@hapi/boom'

import { httpStatus } from '#/common/constants/http-status.js'
import { MAX_PAYLOAD_BYTES } from '#/common/constants/limits.js'

// Every error the service answers with, by its stable code. The UI decides by
// the code, never by the status alone. Titles and details hold nothing from
// the request and nothing about the service's internals. Route-specific codes
// are added here as the routes that use them are built.
const ERRORS = Object.freeze({
  INVALID_DOCUMENT: {
    status: 400,
    title: 'Invalid document',
    detail: 'The request is not a valid JSON:API document'
  },
  INVALID_FORMAT: {
    status: 400,
    title: 'Invalid format',
    detail: 'The value is not in the right format'
  },
  INVALID_QUERY_PARAMETER: {
    status: 400,
    title: 'Invalid query parameter',
    detail: 'The query parameter is not supported'
  },
  INVALID_URI: {
    status: 400,
    title: 'Invalid URI',
    detail: 'The reference must be a valid URI'
  },
  SEARCH_TERMS_TOO_LONG: {
    status: 400,
    title: 'Search terms too long',
    detail: 'Search terms must be 100 characters or fewer'
  },
  SEARCH_TERMS_TOO_SHORT: {
    status: 400,
    title: 'Search terms too short',
    detail: 'Enter at least 2 characters'
  },
  REQUIRED: {
    status: 400,
    title: 'Required',
    detail: 'A required member is missing'
  },
  TOO_LONG: {
    status: 400,
    title: 'Too long',
    detail: 'The value is too long'
  },
  TOO_MANY_ITEMS: {
    status: 400,
    title: 'Too many items',
    detail: 'The list has too many items'
  },
  UNKNOWN_MEMBER: {
    status: 400,
    title: 'Unknown member',
    detail: 'The member is not allowed'
  },
  FORBIDDEN: {
    status: 403,
    title: 'Forbidden',
    detail: 'You do not have permission to do this'
  },
  READ_ONLY: {
    status: 403,
    title: 'Read only',
    detail: 'Only the service sets this member'
  },
  NOT_FOUND: {
    status: 404,
    title: 'Not found',
    detail: 'The resource does not exist'
  },
  UNKNOWN_CODE: {
    status: 404,
    title: 'Unknown code',
    detail: 'The code is not recognised'
  },
  UNKNOWN_ORGANISATION: {
    status: 404,
    title: 'Unknown organisation',
    detail: 'The Organisation does not exist'
  },
  UNKNOWN_PARENT_ORGANISATION: {
    status: 404,
    title: 'Unknown parent organisation',
    detail: 'The parent Organisation does not exist'
  },
  NOT_ACCEPTABLE: {
    status: 406,
    title: 'Not acceptable',
    detail:
      'The Accept header must allow application/vnd.api+json with no media type parameters'
  },
  CODE_IN_USE: {
    status: 409,
    title: 'Code already in use',
    detail: 'The code is already in use'
  },
  ID_MISMATCH: {
    status: 409,
    title: 'Does not match the address',
    detail: 'The type does not match the address'
  },
  NAME_IN_USE: {
    status: 409,
    title: 'Name already in use',
    detail: 'The name is already in use'
  },
  PERSON_ALREADY_REGISTERED: {
    status: 409,
    title: 'Person already registered',
    detail: 'That Person is already registered'
  },
  REVISION_MISMATCH: {
    status: 412,
    title: 'Revision mismatch',
    detail: 'Someone else has saved a change since you opened this page'
  },
  TOO_LARGE: {
    status: 413,
    title: 'Content too large',
    detail: `The request body must be ${MAX_PAYLOAD_BYTES / 1024} KB or smaller`
  },
  UNSUPPORTED_MEDIA_TYPE: {
    status: 415,
    title: 'Unsupported media type',
    detail:
      'The request body must be sent as application/vnd.api+json with no media type parameters other than profile'
  },
  CIRCULAR_HIERARCHY: {
    status: 422,
    title: 'Circular hierarchy',
    detail: 'An Organisation cannot be its own ancestor'
  },
  DELIVERY_MECHANISM_NOT_A_TYPE: {
    status: 422,
    title: 'Not a data asset type',
    detail: 'Delivery mechanisms belong to Distribution Type'
  },
  PERSON_NOT_IN_DIRECTORY: {
    status: 422,
    title: 'Person not in Entra ID',
    detail: 'The person was not found in Entra ID'
  },
  REVISION_REQUIRED: {
    status: 428,
    title: 'Revision required',
    detail: 'Send the ETag from your last read in the If-Match header'
  },
  TOO_MANY_REQUESTS: {
    status: 429,
    title: 'Too many requests',
    detail: 'You have made too many requests. Wait, then try again'
  },
  UNEXPECTED: {
    status: 500,
    title: 'Unexpected error',
    detail: 'Something went wrong'
  },
  DIRECTORY_UNAVAILABLE: {
    status: 503,
    title: 'Directory unavailable',
    detail: 'Microsoft Entra ID could not be reached. Try again later'
  }
})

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

/**
 * Builds a JSON:API error object for one of the service's error codes.
 * @param {keyof typeof ERRORS} code
 * @param {{ detail?: string, source?: { pointer: string } | { parameter: string } }} [options]
 */
export function errorObject(code, { detail, source } = {}) {
  const error = ERRORS[code]

  if (!error) {
    throw new Error(`Unknown error code: ${code}`)
  }

  return {
    status: String(error.status),
    code,
    title: error.title,
    detail: detail ?? error.detail,
    ...(source && { source })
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
