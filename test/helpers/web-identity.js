const FIVE_MINUTES_IN_SECONDS = 5 * 60

export function webIdentityToken(expiresInSeconds = FIVE_MINUTES_IN_SECONDS) {
  const payload = Buffer.from(
    JSON.stringify({
      exp: Math.floor(Date.now() / 1000) + expiresInSeconds,
      sub: 'arn:aws:iam::000000000000:role/example-backend'
    })
  ).toString('base64url')
  return `e30.${payload}.signature`
}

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
