import { MAX_DATA_ASSET_LIST_ITEMS } from '#/common/constants/limits.js'

import { errorObject, jsonApiError } from './errors.js'
import {
  NEGATIVE_BYTE_SIZE,
  NOT_A_DATE,
  NOT_A_REAL_DATE,
  NOT_A_WEB_ADDRESS,
  REVIEW_FREQUENCY_TOO_HIGH,
  REVIEW_FREQUENCY_TOO_LOW,
  SEARCH_TEXT_TOO_LONG,
  SEARCH_TEXT_TOO_SHORT,
  TOO_MANY_KEYWORDS,
  UNKNOWN_LANGUAGE
} from './request-fields.js'

// One request can't make an unbounded number of errors: a 64 KB body could
// hold thousands of unknown members. No real request has this many problems.
export const MAX_VALIDATION_ERRORS = 50
// Fewer are logged, so one request writes a small log line
const MAX_LOGGED_PROBLEMS = 10

// A name from the request (a query parameter or a member) is only sent back,
// or logged, when it's short printable ASCII, so it can't carry control
// characters or a large amount of text. Otherwise the error has no source.
const MAX_ECHOED_NAME_LENGTH = 100
const PRINTABLE_ASCII = /^[\x20-\x7E]+$/

// Joi's error type for a member or query parameter the schema doesn't list
const UNKNOWN_KEY = 'object.unknown'

const CODE_FOR_BODY_PROBLEM = new Map([
  [UNKNOWN_KEY, 'UNKNOWN_MEMBER'],
  ['any.required', 'REQUIRED'],
  ['string.max', 'TOO_LONG'],
  ['array.max', 'TOO_MANY_ITEMS'],
  [NOT_A_WEB_ADDRESS, 'INVALID_URI'],
  [NEGATIVE_BYTE_SIZE, 'NEGATIVE_BYTE_SIZE'],
  [SEARCH_TEXT_TOO_SHORT, 'SEARCH_TERMS_TOO_SHORT'],
  [SEARCH_TEXT_TOO_LONG, 'SEARCH_TERMS_TOO_LONG'],
  [UNKNOWN_LANGUAGE, 'UNKNOWN_LANGUAGE'],
  [NOT_A_DATE, 'NOT_A_DATE'],
  [NOT_A_REAL_DATE, 'NOT_A_REAL_DATE'],
  [REVIEW_FREQUENCY_TOO_LOW, 'REVIEW_FREQUENCY_TOO_LOW'],
  [REVIEW_FREQUENCY_TOO_HIGH, 'REVIEW_FREQUENCY_TOO_HIGH'],
  [TOO_MANY_KEYWORDS, 'TOO_MANY_ITEMS']
])

// A body's problems whose error says more than its code's usual words
const DETAIL_FOR_BODY_PROBLEM = new Map([
  [
    TOO_MANY_KEYWORDS,
    `Enter ${MAX_DATA_ASSET_LIST_ITEMS.keywordIds} keywords or fewer`
  ]
])

// A query parameter's problems that have their own code. Any other is 400
// INVALID_QUERY_PARAMETER
const CODE_FOR_QUERY_PROBLEM = new Map([
  [SEARCH_TEXT_TOO_LONG, 'SEARCH_TERMS_TOO_LONG']
])

const INVALID_QUERY_VALUE_DETAIL = "The query parameter's value is not valid"

/**
 * Builds the JSON:API error for a request that failed Joi validation. A path
 * parameter in the wrong format is the same as an unknown address: 404.
 * @param {'params' | 'query' | 'payload' | 'headers' | 'state'} source
 * @param {{ path: (string | number)[], type: string }[]} [details] Joi's details
 */
export function validationError(source, details = []) {
  if (source === 'params') {
    return jsonApiError([errorObject('NOT_FOUND')])
  }

  const errors = errorsFor(source, details.slice(0, MAX_VALIDATION_ERRORS))
  return jsonApiError(
    errors.length > 0 ? errors : [errorObject(genericCodeFor(source))]
  )
}

/**
 * Describes what failed validation, for the logs: each failing path and
 * Joi's error type, never Joi's message or the value sent. An unknown
 * member or query parameter is logged by where it was found, not its name,
 * because the caller chose the name: it could be anything, even a person's
 * name (threat model T35).
 * @param {{ path: (string | number)[], type: string }[]} [details]
 * @returns {{ path?: string, type: string }[]}
 */
export function describeValidationProblems(details = []) {
  return details.slice(0, MAX_LOGGED_PROBLEMS).map(({ path, type }) => {
    const knownPath = type === UNKNOWN_KEY ? path.slice(0, -1) : path
    const names = knownPath.map(String)
    return names.length > 0 && names.every(isEchoable)
      ? { path: names.join('.'), type }
      : { type }
  })
}

function errorsFor(source, details) {
  if (source === 'query') {
    return queryErrors(details)
  }

  if (source === 'payload') {
    return bodyErrors(details)
  }

  return []
}

function genericCodeFor(source) {
  return (
    {
      query: 'INVALID_QUERY_PARAMETER',
      payload: 'INVALID_DOCUMENT'
    }[source] ?? 'INVALID_FORMAT'
  )
}

function queryErrors(details) {
  const parameters = new Map()

  for (const { path, type } of details) {
    const parameter = String(path[0] ?? '')

    if (!parameters.has(parameter)) {
      parameters.set(parameter, type)
    }
  }

  return [...parameters].map(([parameter, type]) => queryError(parameter, type))
}

function queryError(parameter, type) {
  const source = isEchoable(parameter) ? { parameter } : undefined
  const code = CODE_FOR_QUERY_PROBLEM.get(type)

  if (code) {
    return errorObject(code, { source })
  }

  return errorObject('INVALID_QUERY_PARAMETER', {
    detail: type === UNKNOWN_KEY ? undefined : INVALID_QUERY_VALUE_DETAIL,
    source
  })
}

// Joi can find more than one problem with a value (a number where text in a
// list is expected fails both checks), so each code and member is sent once
function bodyErrors(details) {
  const errors = new Map()

  for (const { path, type } of details) {
    const code =
      path.length === 0
        ? 'INVALID_DOCUMENT'
        : (CODE_FOR_BODY_PROBLEM.get(type) ?? 'INVALID_FORMAT')
    const pointer = toJsonPointer(path)
    const key = `${code} ${pointer}`

    if (!errors.has(key)) {
      errors.set(
        key,
        errorObject(code, {
          detail: DETAIL_FOR_BODY_PROBLEM.get(type),
          source: pointer ? { pointer } : undefined
        })
      )
    }
  }

  return [...errors.values()]
}

// RFC 6901: "~" is written "~0" and "/" is written "~1"
function toJsonPointer(path) {
  const names = path.map(String)

  if (names.length === 0 || !names.every(isEchoable)) {
    return null
  }

  return names
    .map((name) => `/${name.replaceAll('~', '~0').replaceAll('/', '~1')}`)
    .join('')
}

function isEchoable(name) {
  return name.length <= MAX_ECHOED_NAME_LENGTH && PRINTABLE_ASCII.test(name)
}
