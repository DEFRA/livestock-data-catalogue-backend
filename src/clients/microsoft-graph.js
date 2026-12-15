import Joi from 'joi'

import {
  DirectoryUnavailableError,
  directoryFailures
} from '#/clients/directory-failures.js'
import { readValidJson } from '#/clients/directory-responses.js'
import { httpStatus } from '#/common/constants/http-status.js'
import { isMicrosoftGraphAddress } from '#/common/constants/microsoft-graph.js'
import { MILLISECONDS_IN_A_SECOND } from '#/common/constants/time.js'
import { createExpiringCache } from '#/common/helpers/expiring-cache.js'
import { fetchUntilAborted } from '#/common/helpers/timeouts.js'
import {
  LOWER_CASE_UUID_PATTERN,
  LOWER_CASE_UUID_TEXT
} from '#/common/constants/patterns.js'

const SELECTED_FIELDS = 'id,displayName,mail'

export const MAX_IDS_PER_LOOKUP = 15
const MAX_PAGE_SIZE = 999

const MAX_SEARCH_WORDS = 10
const MAX_SEARCH_WORD_LENGTH = 100
const SEARCH_WORD_PATTERN = /^[\p{L}\p{M}\p{N}.'’-]+$/u

const DEFAULT_RETRY_AFTER_SECONDS = 10
const MAX_RETRY_AFTER_SECONDS = 300
const MAX_THROTTLED_USERS = 1000

const SEARCH_DEADLINE_IN_CALL_TIMEOUTS = 2

const MAX_DISPLAY_NAME_LENGTH = 256
const MAX_MAIL_LENGTH = 320
const MAX_NEXT_LINK_LENGTH = 8192

const ANY_CASE_OBJECT_ID = new RegExp(`^${LOWER_CASE_UUID_TEXT}$`, 'i')

const DIRECTORY_USER = Joi.object({
  id: Joi.string().pattern(ANY_CASE_OBJECT_ID).lowercase().required(),
  displayName: Joi.string().max(MAX_DISPLAY_NAME_LENGTH).allow(null, ''),
  mail: Joi.string().max(MAX_MAIL_LENGTH).allow(null, '')
})
const USER_PAGE = Joi.object({
  value: Joi.array().items(DIRECTORY_USER).max(MAX_PAGE_SIZE).required(),
  '@odata.nextLink': Joi.string().max(MAX_NEXT_LINK_LENGTH)
})

function assertObjectId(entraObjectId) {
  if (
    typeof entraObjectId !== 'string' ||
    !LOWER_CASE_UUID_PATTERN.test(entraObjectId)
  ) {
    throw new TypeError('An Entra Object ID must be a lower-case GUID')
  }
}

function searchClause(word) {
  if (
    typeof word !== 'string' ||
    word.length > MAX_SEARCH_WORD_LENGTH ||
    !SEARCH_WORD_PATTERN.test(word)
  ) {
    throw new TypeError(
      'A search word is letters, marks, digits, full stops, apostrophes and hyphens'
    )
  }

  const escaped = word.replaceAll('\\', '\\\\').replaceAll('"', String.raw`\"`)
  return `"displayName:${escaped}"`
}

export function directorySearchExpression(words) {
  if (!Array.isArray(words) || words.length === 0) {
    throw new TypeError('A directory search needs at least one word')
  }

  return words.slice(0, MAX_SEARCH_WORDS).map(searchClause).join(' AND ')
}

function graphQuery(parameters) {
  return Object.entries(parameters)
    .map(([name, value]) => `${name}=${encodeURIComponent(value)}`)
    .join('&')
}

function retryAfterSeconds(header, nowMilliseconds) {
  if (header === null) {
    return DEFAULT_RETRY_AFTER_SECONDS
  }

  const seconds = Number(header)
  if (header.trim() !== '' && Number.isInteger(seconds) && seconds >= 0) {
    return seconds
  }

  const date = Date.parse(header)
  if (Number.isNaN(date)) {
    return DEFAULT_RETRY_AFTER_SECONDS
  }

  return Math.ceil((date - nowMilliseconds) / MILLISECONDS_IN_A_SECOND)
}

function boundedRetryAfterMilliseconds(header, nowMilliseconds) {
  const seconds = retryAfterSeconds(header, nowMilliseconds)
  return (
    Math.min(Math.max(seconds, 1), MAX_RETRY_AFTER_SECONDS) *
    MILLISECONDS_IN_A_SECOND
  )
}

function toDirectoryUser({ id, displayName, mail }) {
  return {
    id,
    name: displayName || null,
    emailAddress: mail || null
  }
}

async function discardBody(response) {
  await Promise.resolve()
    .then(() => response.body?.cancel())
    .catch(() => undefined)
}

function assertLookupIds(entraObjectIds) {
  if (
    !Array.isArray(entraObjectIds) ||
    entraObjectIds.length === 0 ||
    entraObjectIds.length > MAX_IDS_PER_LOOKUP
  ) {
    throw new TypeError(
      `A lookup asks for 1 to ${MAX_IDS_PER_LOOKUP} Entra Object IDs`
    )
  }
  entraObjectIds.forEach(assertObjectId)
}

function userAddress(baseUrl, entraObjectId) {
  assertObjectId(entraObjectId)
  const query = graphQuery({ $select: SELECTED_FIELDS })
  return `${baseUrl}/users/${encodeURIComponent(entraObjectId)}?${query}`
}

function usersAddress(baseUrl, entraObjectIds) {
  assertLookupIds(entraObjectIds)
  const ids = entraObjectIds.map((id) => `'${id}'`).join(',')
  const query = graphQuery({
    $filter: `id in (${ids})`,
    $select: SELECTED_FIELDS
  })
  return `${baseUrl}/users?${query}`
}

function searchAddress(baseUrl, words, pageSize) {
  const query = graphQuery({
    $search: directorySearchExpression(words),
    $select: SELECTED_FIELDS,
    $top: String(Math.min(pageSize, MAX_PAGE_SIZE))
  })
  return `${baseUrl}/users?${query}`
}

function callSignal(timeoutMilliseconds, deadline) {
  const timeout = AbortSignal.timeout(timeoutMilliseconds)
  return deadline ? AbortSignal.any([timeout, deadline]) : timeout
}

async function fetchFromGraph(address, token, { eventualConsistency, signal }) {
  try {
    return await fetchUntilAborted(
      address,
      {
        method: 'GET',
        headers: {
          accept: 'application/json',
          authorization: `Bearer ${token}`,
          ...(eventualConsistency && { consistencylevel: 'eventual' })
        },
        redirect: 'error'
      },
      signal
    )
  } catch (error) {
    throw new DirectoryUnavailableError(
      signal.aborted
        ? directoryFailures.graphTimedOut
        : directoryFailures.graphUnreachable,
      { cause: error }
    )
  }
}

function refusal(
  caller,
  { status, headers },
  { throttledUsers, forgetGraphToken, now }
) {
  if (status === httpStatus.tooManyRequests) {
    throttledUsers.set(
      caller.userId,
      true,
      boundedRetryAfterMilliseconds(headers.get('retry-after'), now())
    )
    return new DirectoryUnavailableError(directoryFailures.graphThrottled, {
      status
    })
  }

  if (status === httpStatus.unauthorised) {
    forgetGraphToken(caller)
  }

  return new DirectoryUnavailableError(directoryFailures.graphRefused, {
    status
  })
}

function createGraphReader({
  baseUrl,
  timeoutMilliseconds,
  graphTokenFor,
  forgetGraphToken,
  now
}) {
  const throttledUsers = createExpiringCache({
    maxEntries: MAX_THROTTLED_USERS,
    now
  })

  async function send(caller, address, { eventualConsistency, deadline }) {
    if (!isMicrosoftGraphAddress(address, baseUrl)) {
      throw new DirectoryUnavailableError(directoryFailures.graphAddressRefused)
    }

    if (throttledUsers.get(caller.userId)) {
      throw new DirectoryUnavailableError(directoryFailures.graphThrottled)
    }

    const token = await graphTokenFor(caller)
    const signal = callSignal(timeoutMilliseconds, deadline)
    const response = await fetchFromGraph(address, token, {
      eventualConsistency,
      signal
    })
    return { response, signal }
  }

  return async function getJson(
    caller,
    address,
    schema,
    { eventualConsistency = false, notFoundIsNull = false, deadline } = {}
  ) {
    const sent = await send(caller, address, { eventualConsistency, deadline })
    const { response } = sent

    if (notFoundIsNull && response.status === httpStatus.notFound) {
      await discardBody(response)
      return null
    }

    if (!response.ok) {
      await discardBody(response)
      throw refusal(caller, response, {
        throttledUsers,
        forgetGraphToken,
        now
      })
    }

    return readValidJson(sent, schema, {
      timedOut: directoryFailures.graphTimedOut,
      invalid: directoryFailures.graphResponseInvalid
    })
  }
}

export function createMicrosoftGraphClient({ now = Date.now, ...settings }) {
  const { baseUrl, timeoutMilliseconds } = settings
  const getJson = createGraphReader({ ...settings, now })

  async function findUser(caller, entraObjectId) {
    const address = userAddress(baseUrl, entraObjectId)
    const user = await getJson(caller, address, DIRECTORY_USER, {
      notFoundIsNull: true
    })

    return user && toDirectoryUser(user)
  }

  async function findUsers(caller, entraObjectIds) {
    const address = usersAddress(baseUrl, entraObjectIds)
    const { value } = await getJson(caller, address, USER_PAGE)

    return value.map(toDirectoryUser)
  }

  async function searchUsers(caller, words, { pageSize, maxPages }) {
    let address = searchAddress(baseUrl, words, pageSize)
    const users = []
    const deadline = AbortSignal.timeout(
      timeoutMilliseconds * SEARCH_DEADLINE_IN_CALL_TIMEOUTS
    )

    for (let page = 1; page <= maxPages; page += 1) {
      const body = await getJson(caller, address, USER_PAGE, {
        eventualConsistency: true,
        deadline
      })
      users.push(...body.value.map(toDirectoryUser))
      address = body['@odata.nextLink']

      if (!address) {
        return { users, complete: true }
      }
    }

    return { users, complete: false }
  }

  return { findUser, findUsers, searchUsers }
}
