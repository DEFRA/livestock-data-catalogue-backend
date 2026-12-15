import { WebIdentityTokenProvider } from '@defra/hapi-auth-oidc'

import {
  MILLISECONDS_IN_A_SECOND,
  SECONDS_IN_A_MINUTE
} from '#/common/constants/time.js'
import { withTimeout } from '#/common/helpers/timeouts.js'

const EARLY_REFRESH_MILLISECONDS =
  SECONDS_IN_A_MINUTE * MILLISECONDS_IN_A_SECOND

function expiryOf(token) {
  try {
    const [, payload] = token.split('.')
    const { exp } = JSON.parse(Buffer.from(payload, 'base64url').toString())
    return Number.isFinite(exp) ? exp * MILLISECONDS_IN_A_SECOND : 0
  } catch {
    return 0
  }
}

export function unexpiredToken(token, now) {
  return typeof token === 'string' && expiryOf(token) > now() ? token : null
}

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

    const token = await withTimeout(
      provider.getCredentials(),
      timeoutMilliseconds
    )
    return unexpiredToken(token, now)
  }
}
