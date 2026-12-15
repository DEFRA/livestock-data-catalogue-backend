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

const GRANT_TYPE = 'urn:ietf:params:oauth:grant-type:jwt-bearer'
const CLIENT_ASSERTION_TYPE =
  'urn:ietf:params:oauth:client-assertion-type:jwt-bearer'
const ON_BEHALF_OF = 'on_behalf_of'

const EXPIRY_MARGIN_SECONDS = SECONDS_IN_A_MINUTE
const MAX_CACHED_USERS = 1000
const BEARER_TOKEN_PATTERN = /^[\w\-.~+/]+=*$/
const MAX_TOKEN_LENGTH = 16_384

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

export function createGraphTokenSource({ now = Date.now, ...settings }) {
  const tokens = createExpiringCache({ maxEntries: MAX_CACHED_USERS, now })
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

  function forgetGraphToken({ userId }) {
    tokens.delete(userId)
  }

  return { graphTokenFor, forgetGraphToken }
}

export function notConfiguredGraphTokens() {
  return {
    graphTokenFor() {
      throw new DirectoryUnavailableError(directoryFailures.notConfigured)
    },
    forgetGraphToken() {
      return undefined
    }
  }
}
