import Boom from '@hapi/boom'

import { httpStatus } from '#/common/constants/http-status.js'
import { ERRORS } from '#/json-api/error-catalogue.js'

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

const UNAUTHORIZED_ERROR = Object.freeze({
  status: '401',
  title: 'Unauthorized'
})

const OTHER_STATUSES = Object.freeze({
  IDENTIFIER_IS_GENERATED: [httpStatus.conflict]
})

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

export function jsonApiError(errors, { headers = {} } = {}) {
  const error = new Boom.Boom('JSON:API error', {
    statusCode: Number(errors[0].status),
    data: { jsonApiErrors: errors }
  })
  Object.assign(error.output.headers, headers)
  return error
}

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
