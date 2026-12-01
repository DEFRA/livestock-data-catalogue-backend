import { WebIdentityTokenProvider } from '@defra/hapi-auth-oidc'

import {
  MILLISECONDS_IN_A_SECOND,
  SECONDS_IN_A_MINUTE
} from '#/common/constants/time.js'
import { withTimeout } from '#/common/helpers/timeouts.js'

// The provider gets a new token this long before the one it keeps expires,
// so a token never expires during the exchange it's sent with
const EARLY_REFRESH_MILLISECONDS =
  SECONDS_IN_A_MINUTE * MILLISECONDS_IN_A_SECOND

// When the time this token expires, from its `exp` claim, in milliseconds,
// or 0 if it isn't a JWT with one. It's only read to decide whether to send
// it: Entra ID checks the token itself
function expiryOf(token) {
  try {
    const [, payload] = token.split('.')
    const { exp } = JSON.parse(Buffer.from(payload, 'base64url').toString())
    return Number.isFinite(exp) ? exp * MILLISECONDS_IN_A_SECOND : 0
  } catch {
    return 0
  }
}

/**
 * The token, if it's a JWT that hasn't expired, otherwise `null`. When STS
 * fails, `@defra/hapi-auth-oidc`'s provider gives back the last token it
 * had, even an expired one, so that's caught here and reported as no token.
 * @param {unknown} token
 * @param {() => number} now
 * @returns {string | null}
 */
export function unexpiredToken(token, now) {
  return typeof token === 'string' && expiryOf(token) > now() ? token : null
}

/**
 * Gives AWS STS calls a timeout. `@defra/hapi-auth-oidc`'s provider makes
 * its own STS client, which waits for ever by default, and keeps one
 * refresh in flight for every caller: so a call that hung would hang every
 * later one. Each call it makes through this has a timeout instead.
 * @param {{ config: { credentials: (options?: object) => Promise<unknown> }, send: (command: unknown, options?: object) => Promise<unknown> }} stsClient
 * @param {number} timeoutMilliseconds
 */
export function withStsTimeouts(stsClient, timeoutMilliseconds) {
  return {
    config: {
      credentials: (options) =>
        withTimeout(stsClient.config.credentials(options), timeoutMilliseconds)
    },
    send: (command) =>
      stsClient.send(command, {
        abortSignal: AbortSignal.timeout(timeoutMilliseconds)
      })
  }
}

/**
 * The backend's client assertion for the on-behalf-of exchange: a
 * short-lived AWS web identity token from STS, for the federated credential
 * on the API's App Registration, so the backend holds no client secret
 * (BD8). `@defra/hapi-auth-oidc`'s `WebIdentityTokenProvider` gets it and
 * keeps it until a minute before it expires, as the frontend does. It's
 * made on first use, so the service starts without AWS credentials, such
 * as locally.
 * @param {{ audience: string, timeoutMilliseconds: number, now?: () => number }} settings
 * @returns {() => Promise<string | null>} the token, or `null` if STS
 *   couldn't give one that hasn't expired. Throws a `TimeoutError` if it
 *   takes too long
 */
export function createWebIdentityClientAssertion({
  audience,
  timeoutMilliseconds,
  now = Date.now
}) {
  let provider = null

  return async function webIdentityClientAssertion() {
    if (!provider) {
      provider = new WebIdentityTokenProvider({
        audience: [audience],
        earlyRefreshMs: EARLY_REFRESH_MILLISECONDS
      })
      provider.stsClient = withStsTimeouts(
        provider.stsClient,
        timeoutMilliseconds
      )
    }

    // No logger is passed: the library would log its error messages
    const token = await withTimeout(
      provider.getCredentials(),
      timeoutMilliseconds
    )
    return unexpiredToken(token, now)
  }
}
