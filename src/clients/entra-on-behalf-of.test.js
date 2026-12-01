import { directoryFailures } from '#/clients/directory-failures.js'
import {
  createGraphTokenSource,
  notConfiguredGraphTokens
} from '#/clients/entra-on-behalf-of.js'

const TOKEN_ENDPOINT =
  'https://login.microsoftonline.com/11111111-2222-4333-8444-555555555555/oauth2/v2.0/token'
const CLIENT_ID = 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee'
const SCOPE = 'https://graph.microsoft.com/User.ReadBasic.All'
const WEB_IDENTITY_TOKEN = 'web.identity.token'
const ONE_HOUR_IN_SECONDS = 3600

const firstUser = Object.freeze({
  userId: '00000000-0000-4000-8000-000000000001',
  accessToken: 'first.user.access-token'
})
const secondUser = Object.freeze({
  userId: '00000000-0000-4000-8000-000000000002',
  accessToken: 'second.user.access-token'
})

function tokenResponse(accessToken, expiresIn = ONE_HOUR_IN_SECONDS) {
  return {
    status: 200,
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      token_type: 'Bearer',
      scope: SCOPE,
      expires_in: expiresIn,
      ext_expires_in: expiresIn,
      access_token: accessToken
    })
  }
}

// Answers each exchange with a Graph token named after the user's token, so
// a test can tell whose it is
function graphTokenNamedAfterUser() {
  globalThis.fetchMock.mockResponse(async (request) => {
    const form = new URLSearchParams(await request.clone().text())
    return tokenResponse(`graph.for.${form.get('assertion')}`)
  })
}

describe('#createGraphTokenSource', () => {
  let time
  let clientAssertion

  function tokenSource(settings = {}) {
    return createGraphTokenSource({
      tokenEndpoint: TOKEN_ENDPOINT,
      clientId: CLIENT_ID,
      scope: SCOPE,
      timeoutMilliseconds: 1000,
      clientAssertion,
      now: () => time,
      ...settings
    })
  }

  beforeEach(() => {
    time = 1_000_000
    clientAssertion = vi.fn().mockResolvedValue(WEB_IDENTITY_TOKEN)
  })

  afterEach(() => {
    globalThis.fetchMock.resetMocks()
  })

  test("exchanges the user's token on their behalf for the named Graph permission, with the web identity token as the client assertion", async () => {
    graphTokenNamedAfterUser()

    const graphToken = await tokenSource().graphTokenFor(firstUser)

    expect(graphToken).toBe('graph.for.first.user.access-token')
    const [request] = globalThis.fetchMock.requests()
    expect(request.url).toBe(TOKEN_ENDPOINT)
    expect(request.method).toBe('POST')
    expect(request.headers.get('content-type')).toBe(
      'application/x-www-form-urlencoded'
    )
    expect(request.redirect).toBe('error')
    expect(
      Object.fromEntries(new URLSearchParams(await request.text()))
    ).toEqual({
      grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
      client_id: CLIENT_ID,
      client_assertion_type:
        'urn:ietf:params:oauth:client-assertion-type:jwt-bearer',
      client_assertion: WEB_IDENTITY_TOKEN,
      assertion: firstUser.accessToken,
      scope: SCOPE,
      requested_token_use: 'on_behalf_of'
    })
  })

  test('never asks for .default or an app-only token', async () => {
    graphTokenNamedAfterUser()

    await tokenSource().graphTokenFor(firstUser)

    const form = new URLSearchParams(
      await globalThis.fetchMock.requests()[0].text()
    )
    expect(form.get('scope')).not.toContain('.default')
    expect(form.get('grant_type')).not.toBe('client_credentials')
  })

  test("keeps each user's Graph token for them, and never uses one user's token for another", async () => {
    graphTokenNamedAfterUser()
    const source = tokenSource()

    const first = await source.graphTokenFor(firstUser)
    const second = await source.graphTokenFor(secondUser)
    const firstAgain = await source.graphTokenFor(firstUser)

    expect(first).toBe('graph.for.first.user.access-token')
    expect(second).toBe('graph.for.second.user.access-token')
    expect(firstAgain).toBe(first)
    expect(globalThis.fetchMock.requests()).toHaveLength(2)
  })

  test("makes one exchange for a user's calls that ask at the same time", async () => {
    graphTokenNamedAfterUser()
    const source = tokenSource()

    const tokens = await Promise.all([
      source.graphTokenFor(firstUser),
      source.graphTokenFor(firstUser),
      source.graphTokenFor(secondUser)
    ])

    expect(tokens).toEqual([
      'graph.for.first.user.access-token',
      'graph.for.first.user.access-token',
      'graph.for.second.user.access-token'
    ])
    expect(globalThis.fetchMock.requests()).toHaveLength(2)
  })

  test('asks again after an exchange that failed, rather than keeping the failure', async () => {
    globalThis.fetchMock.mockResponseOnce({ status: 500, body: '' })
    graphTokenNamedAfterUser()
    const source = tokenSource()

    await expect(source.graphTokenFor(firstUser)).rejects.toMatchObject({
      code: directoryFailures.tokenExchangeRefused
    })
    await expect(source.graphTokenFor(firstUser)).resolves.toBe(
      'graph.for.first.user.access-token'
    )
  })

  test('gets a new Graph token a minute before the kept one expires', async () => {
    graphTokenNamedAfterUser()
    const source = tokenSource()
    await source.graphTokenFor(firstUser)

    time += (ONE_HOUR_IN_SECONDS - 60) * 1000

    await source.graphTokenFor(firstUser)
    expect(globalThis.fetchMock.requests()).toHaveLength(2)
  })

  test('keeps no Graph token that would expire within a minute', async () => {
    globalThis.fetchMock.mockResponse(tokenResponse('short.lived', 60))
    const source = tokenSource()

    await source.graphTokenFor(firstUser)
    await source.graphTokenFor(firstUser)

    expect(globalThis.fetchMock.requests()).toHaveLength(2)
  })

  test("gets a new Graph token once a user's kept one is forgotten", async () => {
    graphTokenNamedAfterUser()
    const source = tokenSource()
    await source.graphTokenFor(firstUser)

    source.forgetGraphToken(firstUser)
    await source.graphTokenFor(firstUser)

    expect(globalThis.fetchMock.requests()).toHaveLength(2)
  })

  test.each([
    ['no user ID', { accessToken: 'token' }],
    [
      'a user ID that is not an Entra Object ID',
      { userId: 'someone', accessToken: 'token' }
    ],
    ['no access token', { userId: firstUser.userId }],
    ['an empty access token', { userId: firstUser.userId, accessToken: '' }]
  ])('refuses a caller with %s', async (_scenario, caller) => {
    await expect(tokenSource().graphTokenFor(caller)).rejects.toThrow(TypeError)
    expect(globalThis.fetchMock.requests()).toHaveLength(0)
  })

  test('fails when the token exchange times out', async () => {
    globalThis.fetchMock.mockResponse(() => new Promise(() => {}))

    await expect(
      tokenSource({ timeoutMilliseconds: 20 }).graphTokenFor(firstUser)
    ).rejects.toMatchObject({
      name: 'DirectoryUnavailableError',
      code: directoryFailures.tokenExchangeTimedOut
    })
  })

  test('fails when the token response takes too long to arrive', async () => {
    globalThis.fetchMock.mockResponse(
      () => new Response(new ReadableStream({ start() {} }))
    )

    await expect(
      tokenSource({ timeoutMilliseconds: 20 }).graphTokenFor(firstUser)
    ).rejects.toMatchObject({ code: directoryFailures.tokenExchangeTimedOut })
  })

  test("fails when Entra ID's token endpoint can't be reached", async () => {
    const networkError = Object.assign(new TypeError('fetch failed'), {
      cause: { code: 'ECONNREFUSED' }
    })
    globalThis.fetchMock.mockReject(networkError)

    await expect(tokenSource().graphTokenFor(firstUser)).rejects.toMatchObject({
      code: directoryFailures.tokenExchangeUnreachable,
      cause: networkError
    })
  })

  test("fails with Entra ID's error code when it refuses the exchange", async () => {
    globalThis.fetchMock.mockResponse({
      status: 400,
      body: JSON.stringify({
        error: 'invalid_grant',
        error_description: 'AADSTS50013: the assertion is not valid'
      })
    })

    await expect(tokenSource().graphTokenFor(firstUser)).rejects.toMatchObject({
      code: directoryFailures.tokenExchangeRefused,
      status: 400,
      entraError: 'invalid_grant'
    })
  })

  test.each([
    ['no JSON', 'Bad gateway'],
    ['an error code that could hold anything', '{"error":"Not A Code!"}']
  ])('keeps no error code from a refusal with %s', async (_scenario, body) => {
    globalThis.fetchMock.mockResponse({ status: 502, body })

    const error = await tokenSource()
      .graphTokenFor(firstUser)
      .catch((caught) => caught)

    expect(error).toMatchObject({
      code: directoryFailures.tokenExchangeRefused,
      status: 502
    })
    expect(error.entraError).toBeUndefined()
  })

  test.each([
    ['is not JSON', 'not json'],
    [
      'has no access token',
      JSON.stringify({ token_type: 'Bearer', expires_in: 3600 })
    ],
    [
      'is not a bearer token',
      JSON.stringify({
        token_type: 'pop',
        expires_in: 3600,
        access_token: 'token'
      })
    ],
    [
      'has an access token with characters a token never has',
      JSON.stringify({
        token_type: 'Bearer',
        expires_in: 3600,
        access_token: 'token with spaces'
      })
    ],
    [
      'has no lifetime',
      JSON.stringify({ token_type: 'Bearer', access_token: 'token' })
    ]
  ])('fails when the token response %s', async (_scenario, body) => {
    globalThis.fetchMock.mockResponse({ status: 200, body })

    await expect(tokenSource().graphTokenFor(firstUser)).rejects.toMatchObject({
      code: directoryFailures.tokenResponseInvalid
    })
  })

  test("fails without calling Entra ID when there's no web identity token", async () => {
    clientAssertion.mockResolvedValue(null)

    await expect(tokenSource().graphTokenFor(firstUser)).rejects.toMatchObject({
      code: directoryFailures.clientAssertionUnavailable
    })
    expect(globalThis.fetchMock.requests()).toHaveLength(0)
  })

  test('fails without calling Entra ID when the web identity token can’t be got', async () => {
    const stsFailure = new Error('STS timed out')
    clientAssertion.mockRejectedValue(stsFailure)

    await expect(tokenSource().graphTokenFor(firstUser)).rejects.toMatchObject({
      code: directoryFailures.clientAssertionUnavailable,
      cause: stsFailure
    })
    expect(globalThis.fetchMock.requests()).toHaveLength(0)
  })

  test('holds at most 1,000 users’ Graph tokens', async () => {
    graphTokenNamedAfterUser()
    const source = tokenSource()

    for (let index = 0; index <= 1000; index += 1) {
      const suffix = String(index).padStart(12, '0')
      await source.graphTokenFor({
        userId: `00000000-0000-4000-8000-${suffix}`,
        accessToken: `user-${index}`
      })
    }
    // The first user's token was dropped to make room, so it's asked for
    // again
    await source.graphTokenFor({
      userId: '00000000-0000-4000-8000-000000000000',
      accessToken: 'user-0'
    })

    expect(globalThis.fetchMock.requests()).toHaveLength(1002)
  })
})

describe('#notConfiguredGraphTokens', () => {
  test('fails every Graph token request closed, and has no token to forget', () => {
    const tokens = notConfiguredGraphTokens()

    expect(() => tokens.graphTokenFor(firstUser)).toThrow(
      expect.objectContaining({ code: directoryFailures.notConfigured })
    )
    expect(tokens.forgetGraphToken(firstUser)).toBeUndefined()
  })
})
