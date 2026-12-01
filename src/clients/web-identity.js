import { WebIdentityTokenProvider } from '@defra/hapi-auth-oidc'

import { withTimeout } from '#/common/helpers/timeouts.js'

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
 * keeps it until it expires, as the frontend does. It's made on first use,
 * so the service starts without AWS credentials, such as locally.
 * @param {{ audience: string, timeoutMilliseconds: number }} settings
 * @returns {() => Promise<string | null>} the token, or `null` if STS
 *   couldn't give one. Throws a `TimeoutError` if it takes too long
 */
export function createWebIdentityClientAssertion({
  audience,
  timeoutMilliseconds
}) {
  let provider = null

  return function webIdentityClientAssertion() {
    if (!provider) {
      provider = new WebIdentityTokenProvider({ audience: [audience] })
      provider.stsClient = withStsTimeouts(
        provider.stsClient,
        timeoutMilliseconds
      )
    }

    // No logger is passed: the library would log its error messages
    return withTimeout(provider.getCredentials(), timeoutMilliseconds)
  }
}
