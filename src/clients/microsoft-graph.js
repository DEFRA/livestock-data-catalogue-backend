import Joi from 'joi'

import {
  DirectoryUnavailableError,
  directoryFailures
} from '#/clients/directory-failures.js'
import { httpStatus } from '#/common/constants/http-status.js'
import { isMicrosoftGraphAddress } from '#/common/constants/microsoft-graph.js'
import {
  fetchUntilAborted,
  readJsonUntilAborted
} from '#/common/helpers/timeouts.js'
import {
  LOWER_CASE_UUID_PATTERN,
  LOWER_CASE_UUID_TEXT
} from '#/common/constants/patterns.js'

// Only these are ever asked for or kept: a user's Entra Object ID, name and
// email address (UK GDPR data minimisation; API, section 7)
const SELECTED_FIELDS = 'id,displayName,mail'

/** The most Entra Object IDs one lookup asks for (`$filter=id in (…)`). */
export const MAX_IDS_PER_LOOKUP = 15
// Microsoft Graph's own largest page of users
const MAX_PAGE_SIZE = 999

// Search words go into `$search`, so they're limited and escaped there,
// whatever the route allowed (threat model review)
const MAX_SEARCH_WORDS = 10
const MAX_SEARCH_WORD_LENGTH = 100
const SEARCH_WORD_PATTERN = /^[\p{L}\p{M}\p{N}.'’-]+$/u

// When Graph throttles the service (429), it waits for `Retry-After`: this
// long if Graph gives none, and never longer than the most
const DEFAULT_RETRY_AFTER_SECONDS = 10
const MAX_RETRY_AFTER_SECONDS = 300
const MILLISECONDS_IN_A_SECOND = 1000

// Graph's limits on these properties, and a bound on its next-page links
const MAX_DISPLAY_NAME_LENGTH = 256
const MAX_MAIL_LENGTH = 320
const MAX_NEXT_LINK_LENGTH = 8192

const ANY_CASE_OBJECT_ID = new RegExp(`^${LOWER_CASE_UUID_TEXT}$`, 'i')

// Graph's responses are checked before use: anything else is a failure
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

  // `$search` terms are in double quotes, so a backslash or double quote in
  // one would be escaped. The pattern already refuses both
  const escaped = word.replaceAll('\\', '\\\\').replaceAll('"', String.raw`\"`)
  return `"displayName:${escaped}"`
}

/**
 * The `$search` expression that finds users whose display name has a word
 * starting with each of these words, such as
 * `"displayName:ex" AND "displayName:own"`. At most 10 words are used.
 * @param {string[]} words from `searchWords`
 * @returns {string}
 */
export function directorySearchExpression(words) {
  if (!Array.isArray(words) || words.length === 0) {
    throw new TypeError('A directory search needs at least one word')
  }

  return words.slice(0, MAX_SEARCH_WORDS).map(searchClause).join(' AND ')
}

// Each value is percent-encoded, so no search word or ID can change the
// address's shape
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
  try {
    await response.body?.cancel()
  } catch {
    // Nothing more to read
  }
}

/**
 * Microsoft Graph, read with each signed-in user's own delegated token
 * (BD8, ADR 0005). Every call goes through the CDP proxy (Node's `fetch`,
 * with `NODE_USE_ENV_PROXY`) and has a timeout. Every address, including
 * Graph's next-page links, must be under the configured Graph base address
 * on `https://graph.microsoft.com`, or the call fails before the token is
 * asked for. A 429 makes every call fail at once until its `Retry-After`
 * has passed. Responses are checked against a schema, and only users' IDs,
 * names and email addresses are kept. Any failure is a
 * `DirectoryUnavailableError`. Nothing is logged here.
 * @param {object} settings
 * @param {string} settings.baseUrl such as `https://graph.microsoft.com/v1.0`
 * @param {number} settings.timeoutMilliseconds for each call
 * @param {(caller: object) => Promise<string>} settings.graphTokenFor
 * @param {(caller: object) => void} settings.forgetGraphToken
 * @param {() => number} [settings.now]
 */
export function createMicrosoftGraphClient({
  baseUrl,
  timeoutMilliseconds,
  graphTokenFor,
  forgetGraphToken,
  now = Date.now
}) {
  let throttledUntil = 0

  async function send(caller, address, { eventualConsistency }) {
    // Before the token is even asked for, so it's never sent anywhere else
    if (!isMicrosoftGraphAddress(address, baseUrl)) {
      throw new DirectoryUnavailableError(directoryFailures.graphAddressRefused)
    }

    if (now() < throttledUntil) {
      throw new DirectoryUnavailableError(directoryFailures.graphThrottled)
    }

    const token = await graphTokenFor(caller)
    const signal = AbortSignal.timeout(timeoutMilliseconds)

    try {
      const response = await fetchUntilAborted(
        address,
        {
          method: 'GET',
          headers: {
            accept: 'application/json',
            authorization: `Bearer ${token}`,
            // `$search` needs it (Microsoft Graph advanced queries)
            ...(eventualConsistency && { consistencylevel: 'eventual' })
          },
          // A redirect could take the token somewhere else
          redirect: 'error'
        },
        signal
      )
      return { response, signal }
    } catch (error) {
      throw new DirectoryUnavailableError(
        signal.aborted
          ? directoryFailures.graphTimedOut
          : directoryFailures.graphUnreachable,
        { cause: error }
      )
    }
  }

  function refusal(caller, { status, headers }) {
    if (status === httpStatus.tooManyRequests) {
      throttledUntil =
        now() + boundedRetryAfterMilliseconds(headers.get('retry-after'), now())
      return new DirectoryUnavailableError(directoryFailures.graphThrottled, {
        status
      })
    }

    // The user's Graph token was refused, so the next call gets a new one
    if (status === httpStatus.unauthorised) {
      forgetGraphToken(caller)
    }

    return new DirectoryUnavailableError(directoryFailures.graphRefused, {
      status
    })
  }

  async function readBody({ response, signal }, schema) {
    let body
    try {
      body = await readJsonUntilAborted(response, signal)
    } catch (error) {
      throw new DirectoryUnavailableError(
        signal.aborted
          ? directoryFailures.graphTimedOut
          : directoryFailures.graphResponseInvalid,
        { cause: error }
      )
    }

    const { value, error } = schema.validate(body, { stripUnknown: true })
    if (error) {
      throw new DirectoryUnavailableError(
        directoryFailures.graphResponseInvalid
      )
    }

    return value
  }

  async function getJson(
    caller,
    address,
    schema,
    { eventualConsistency = false, notFoundIsNull = false } = {}
  ) {
    const sent = await send(caller, address, { eventualConsistency })
    const { response } = sent

    if (notFoundIsNull && response.status === httpStatus.notFound) {
      await discardBody(response)
      return null
    }

    if (!response.ok) {
      await discardBody(response)
      throw refusal(caller, response)
    }

    return readBody(sent, schema)
  }

  /**
   * One user, or `null` if Microsoft Entra ID doesn't know the ID, such as
   * someone who has left.
   * @param {{ userId: string, accessToken: string }} caller
   * @param {string} entraObjectId a lower-case GUID
   * @returns {Promise<{ id: string, name: string | null, emailAddress: string | null } | null>}
   */
  async function findUser(caller, entraObjectId) {
    assertObjectId(entraObjectId)
    const address = `${baseUrl}/users/${encodeURIComponent(entraObjectId)}?${graphQuery({ $select: SELECTED_FIELDS })}`
    const user = await getJson(caller, address, DIRECTORY_USER, {
      notFoundIsNull: true
    })

    return user && toDirectoryUser(user)
  }

  /**
   * The users Microsoft Entra ID knows of up to 15 IDs. An ID it doesn't
   * know is left out.
   * @param {{ userId: string, accessToken: string }} caller
   * @param {string[]} entraObjectIds lower-case GUIDs
   * @returns {Promise<{ id: string, name: string | null, emailAddress: string | null }[]>}
   */
  async function findUsers(caller, entraObjectIds) {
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

    const ids = entraObjectIds.map((id) => `'${id}'`).join(',')
    const filter = `id in (${ids})`
    const address = `${baseUrl}/users?${graphQuery({
      $filter: filter,
      $select: SELECTED_FIELDS
    })}`
    const { value } = await getJson(caller, address, USER_PAGE)

    return value.map(toDirectoryUser)
  }

  /**
   * The users whose display name has a word starting with each search
   * word, following Graph's next-page links up to `maxPages` pages.
   * @param {{ userId: string, accessToken: string }} caller
   * @param {string[]} words
   * @param {{ pageSize: number, maxPages: number }} options
   * @returns {Promise<{ users: object[], complete: boolean }>} `complete` is
   *   false if there were more pages than `maxPages`
   */
  async function searchUsers(caller, words, { pageSize, maxPages }) {
    let address = `${baseUrl}/users?${graphQuery({
      $search: directorySearchExpression(words),
      $select: SELECTED_FIELDS,
      $top: String(Math.min(pageSize, MAX_PAGE_SIZE))
    })}`
    const users = []

    for (let page = 1; page <= maxPages; page += 1) {
      const body = await getJson(caller, address, USER_PAGE, {
        eventualConsistency: true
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
