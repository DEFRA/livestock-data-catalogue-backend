// Stand-ins for the AWS web identity token, so tests never call AWS STS
// (BD12). The tokens are only shaped like JWTs: nothing checks a signature.

const FIVE_MINUTES_IN_SECONDS = 5 * 60

/**
 * A web identity token that expires this many seconds from now.
 * @param {number} [expiresInSeconds]
 * @returns {string}
 */
export function webIdentityToken(expiresInSeconds = FIVE_MINUTES_IN_SECONDS) {
  const payload = Buffer.from(
    JSON.stringify({
      exp: Math.floor(Date.now() / 1000) + expiresInSeconds,
      sub: 'arn:aws:iam::000000000000:role/example-backend'
    })
  ).toString('base64url')
  return `e30.${payload}.signature`
}

/**
 * A stand-in for `@defra/hapi-auth-oidc`, whose `WebIdentityTokenProvider`
 * always gives a token that hasn't expired. Use it in `vi.mock`:
 * `vi.mock('@defra/hapi-auth-oidc', async () => (await import('#test/helpers/web-identity.js')).hapiAuthOidcStandIn())`
 */
export function hapiAuthOidcStandIn() {
  return {
    WebIdentityTokenProvider: vi.fn(function () {
      return {
        stsClient: { config: { credentials: vi.fn() }, send: vi.fn() },
        getCredentials: vi.fn(async () => webIdentityToken())
      }
    })
  }
}
