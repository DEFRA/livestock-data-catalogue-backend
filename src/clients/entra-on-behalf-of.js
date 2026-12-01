import Joi from 'joi'

import {
  DirectoryUnavailableError,
  directoryFailures
} from '#/clients/directory-failures.js'
import { createExpiringCache } from '#/common/helpers/expiring-cache.js'
import {
  fetchUntilAborted,
  readJsonUntilAborted
} from '#/common/helpers/timeouts.js'
import { LOWER_CASE_UUID_PATTERN } from '#/common/constants/patterns.js'

// The on-behalf-of exchange (RFC 7523, as Microsoft Entra ID runs it): the
// user's access token is the assertion, and the backend's AWS web identity
// token is its client assertion, for the federated credential
const GRANT_TYPE = 'urn:ietf:params:oauth:grant-type:jwt-bearer'
const CLIENT_ASSERTION_TYPE =
  'urn:ietf:params:oauth:client-assertion-type:jwt-bearer'
const ON_BEHALF_OF = 'on_behalf_of'

// A Graph token is used until a minute before it expires, so it never
// expires on its way to Graph
const EXPIRY_MARGIN_SECONDS = 60
const MILLISECONDS_IN_A_SECOND = 1000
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
export function createGraphTokenSource({
  tokenEndpoint,
  clientId,
  scope,
  timeoutMilliseconds,
  clientAssertion,
  now = Date.now
}) {
  const tokens = createExpiringCache({ maxEntries: MAX_CACHED_USERS, now })

  async function backendAssertion() {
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

  async function exchange(accessToken) {
    const body = new URLSearchParams({
      grant_type: GRANT_TYPE,
      client_id: clientId,
      client_assertion_type: CLIENT_ASSERTION_TYPE,
      client_assertion: await backendAssertion(),
      assertion: accessToken,
      scope,
      requested_token_use: ON_BEHALF_OF
    })
    const signal = AbortSignal.timeout(timeoutMilliseconds)

    try {
      const response = await fetchUntilAborted(
        tokenEndpoint,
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

  async function readToken({ response, signal }) {
    if (!response.ok) {
      throw new DirectoryUnavailableError(
        directoryFailures.tokenExchangeRefused,
        { status: response.status, entraError: await readEntraError(response) }
      )
    }

    let body
    try {
      body = await readJsonUntilAborted(response, signal)
    } catch (error) {
      throw new DirectoryUnavailableError(
        signal.aborted
          ? directoryFailures.tokenExchangeTimedOut
          : directoryFailures.tokenResponseInvalid,
        { cause: error }
      )
    }

    const { value, error } = TOKEN_RESPONSE.validate(body, {
      stripUnknown: true
    })
    if (error) {
      throw new DirectoryUnavailableError(
        directoryFailures.tokenResponseInvalid
      )
    }

    return value
  }

  /**
   * A Graph token for this signed-in user.
   * @param {{ userId: string, accessToken: string }} caller the user's
   *   validated Entra Object ID and their access token
   * @returns {Promise<string>}
   */
  async function graphTokenFor(caller) {
    assertCaller(caller)
    const kept = tokens.get(caller.userId)

    if (kept) {
      return kept
    }

    const { access_token: graphToken, expires_in: lifetimeSeconds } =
      await readToken(await exchange(caller.accessToken))
    const keepSeconds = lifetimeSeconds - EXPIRY_MARGIN_SECONDS

    if (keepSeconds > 0) {
      tokens.set(
        caller.userId,
        graphToken,
        keepSeconds * MILLISECONDS_IN_A_SECOND
      )
    }

    return graphToken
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
