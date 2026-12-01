import Joi from 'joi'

import {
  DirectoryUnavailableError,
  directoryFailures
} from '#/clients/directory-failures.js'
import { readValidJson } from '#/clients/directory-responses.js'
import { createExpiringCache } from '#/common/helpers/expiring-cache.js'
import { fetchUntilAborted } from '#/common/helpers/timeouts.js'
import { LOWER_CASE_UUID_PATTERN } from '#/common/constants/patterns.js'
import {
  MILLISECONDS_IN_A_SECOND,
  SECONDS_IN_A_MINUTE
} from '#/common/constants/time.js'

// The on-behalf-of exchange (RFC 7523, as Microsoft Entra ID runs it): the
// user's access token is the assertion, and the backend's AWS web identity
// token is its client assertion, for the federated credential
const GRANT_TYPE = 'urn:ietf:params:oauth:grant-type:jwt-bearer'
const CLIENT_ASSERTION_TYPE =
  'urn:ietf:params:oauth:client-assertion-type:jwt-bearer'
const ON_BEHALF_OF = 'on_behalf_of'

// A Graph token is used until a minute before it expires, so it never
// expires on its way to Graph
const EXPIRY_MARGIN_SECONDS = SECONDS_IN_A_MINUTE
// Far more users than one instance serves while their tokens last, so it
// bounds memory without dropping a real user's token
const MAX_CACHED_USERS = 1000
// RFC 6750 bearer token characters, as the auth plugin accepts them
const BEARER_TOKEN_PATTERN = /^[\w\-.~+/]+=*$/
const MAX_TOKEN_LENGTH = 16_384

// Only what's used is kept from the response
const TOKEN_RESPONSE = Joi.object({
  token_type: Joi.string().valid('Bearer').insensitive().required(),
  access_token: Joi.string()
    .max(MAX_TOKEN_LENGTH)
    .pattern(BEARER_TOKEN_PATTERN)
    .required(),
  expires_in: Joi.number().integer().min(1).required()
})

function assertCaller({ userId, accessToken }) {
  if (
    typeof userId !== 'string' ||
    !LOWER_CASE_UUID_PATTERN.test(userId) ||
    typeof accessToken !== 'string' ||
    accessToken === ''
  ) {
    throw new TypeError(
      "A Graph token is only ever asked for with a signed-in user's validated token"
    )
  }
}

async function readEntraError(response) {
  try {
    const body = await response.json()
    return body?.error
  } catch {
    return undefined
  }
}

// The backend's client assertion: its AWS web identity token. Without one
// the exchange can't go ahead
async function backendAssertion(clientAssertion) {
  try {
    const assertion = await clientAssertion()
    if (typeof assertion === 'string' && assertion !== '') {
      return assertion
    }
  } catch (error) {
    throw new DirectoryUnavailableError(
      directoryFailures.clientAssertionUnavailable,
      { cause: error }
    )
  }

  throw new DirectoryUnavailableError(
    directoryFailures.clientAssertionUnavailable
  )
}

// Sends the on-behalf-of exchange for the user's access token
async function exchange(settings, accessToken) {
  const body = new URLSearchParams({
    grant_type: GRANT_TYPE,
    client_id: settings.clientId,
    client_assertion_type: CLIENT_ASSERTION_TYPE,
    client_assertion: await backendAssertion(settings.clientAssertion),
    assertion: accessToken,
    scope: settings.scope,
    requested_token_use: ON_BEHALF_OF
  })
  const signal = AbortSignal.timeout(settings.timeoutMilliseconds)

  try {
    const response = await fetchUntilAborted(
      settings.tokenEndpoint,
      {
        method: 'POST',
        headers: {
          accept: 'application/json',
          'content-type': 'application/x-www-form-urlencoded'
        },
        body,
        redirect: 'error'
      },
      signal
    )
    return { response, signal }
  } catch (error) {
    throw new DirectoryUnavailableError(
      signal.aborted
        ? directoryFailures.tokenExchangeTimedOut
        : directoryFailures.tokenExchangeUnreachable,
      { cause: error }
    )
  }
}

// The Graph token and its lifetime from Entra ID's answer, or a failure
// with Entra ID's error code
async function readToken(sent) {
  const { response } = sent

  if (!response.ok) {
    throw new DirectoryUnavailableError(
      directoryFailures.tokenExchangeRefused,
      { status: response.status, entraError: await readEntraError(response) }
    )
  }

  return readValidJson(sent, TOKEN_RESPONSE, {
    timedOut: directoryFailures.tokenExchangeTimedOut,
    invalid: directoryFailures.tokenResponseInvalid
  })
}

/**
 * Gets delegated Microsoft Graph tokens through the on-behalf-of exchange,
 * one for each signed-in user (BD8, ADR 0005). Only ever call it with a
 * user whose access token the auth plugin has already validated.
 *
 * - It asks for the named scope `User.ReadBasic.All`, never `.default`, and
 *   never for an app-only token.
 * - Each user's Graph token is kept for that user only, by their validated
 *   Entra Object ID, until a minute before it expires: one user's token is
 *   never used for another. At most 1,000 users' tokens are kept.
 * - Tokens are never logged. A failure is a `DirectoryUnavailableError`
 *   with a reason code, and Entra ID's error code when it gives one.
 * @param {object} settings
 * @param {string} settings.tokenEndpoint Entra ID's v2.0 token endpoint for
 *   the tenant
 * @param {string} settings.clientId the API App Registration's client ID
 * @param {string} settings.scope the Graph permission, by name
 * @param {number} settings.timeoutMilliseconds for each exchange
 * @param {() => Promise<string | null>} settings.clientAssertion the
 *   backend's web identity token
 * @param {() => number} [settings.now]
 */
export function createGraphTokenSource({ now = Date.now, ...settings }) {
  const tokens = createExpiringCache({ maxEntries: MAX_CACHED_USERS, now })
  // The exchange in flight for each user, by their Entra Object ID
  const exchanges = new Map()

  async function newGraphToken({ userId, accessToken }) {
    const { access_token: graphToken, expires_in: lifetimeSeconds } =
      await readToken(await exchange(settings, accessToken))
    const keepSeconds = lifetimeSeconds - EXPIRY_MARGIN_SECONDS

    if (keepSeconds > 0) {
      tokens.set(userId, graphToken, keepSeconds * MILLISECONDS_IN_A_SECOND)
    }

    return graphToken
  }

  /**
   * A Graph token for this signed-in user. While one is being got for
   * them, other calls for the same user wait for it, so a page that reads
   * several groups of people makes one exchange.
   * @param {{ userId: string, accessToken: string }} caller the user's
   *   validated Entra Object ID and their access token
   * @returns {Promise<string>}
   */
  async function graphTokenFor(caller) {
    assertCaller(caller)
    const { userId } = caller
    const kept = tokens.get(userId)

    if (kept) {
      return kept
    }

    if (!exchanges.has(userId)) {
      exchanges.set(
        userId,
        newGraphToken(caller).finally(() => exchanges.delete(userId))
      )
    }

    return exchanges.get(userId)
  }

  /**
   * Forgets a user's Graph token, such as when Graph refuses it.
   * @param {{ userId: string }} caller
   */
  function forgetGraphToken({ userId }) {
    tokens.delete(userId)
  }

  return { graphTokenFor, forgetGraphToken }
}

/**
 * The token source when Microsoft Entra ID isn't set up, such as locally:
 * every Graph token request fails closed, so no call goes out.
 * @returns {{ graphTokenFor: () => never, forgetGraphToken: () => void }}
 */
export function notConfiguredGraphTokens() {
  return {
    graphTokenFor() {
      throw new DirectoryUnavailableError(directoryFailures.notConfigured)
    },
    forgetGraphToken() {
      // There's no token to forget
    }
  }
}
