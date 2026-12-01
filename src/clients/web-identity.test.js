import { WebIdentityTokenProvider } from '@defra/hapi-auth-oidc'

import {
  createWebIdentityClientAssertion,
  unexpiredToken,
  withStsTimeouts
} from '#/clients/web-identity.js'
import { TimeoutError } from '#/common/helpers/timeouts.js'
import { webIdentityToken } from '#test/helpers/web-identity.js'

vi.mock('@defra/hapi-auth-oidc', () => ({
  WebIdentityTokenProvider: vi.fn()
}))

const AUDIENCE = 'api://AzureADTokenExchange'
const WEB_IDENTITY_TOKEN = webIdentityToken()

function never() {
  return new Promise(() => {})
}

describe('#withStsTimeouts', () => {
  test('gives every STS call an abort signal that times out', async () => {
    const stsClient = {
      config: { credentials: vi.fn() },
      send: vi.fn().mockResolvedValue({ WebIdentityToken: WEB_IDENTITY_TOKEN })
    }
    const command = { name: 'GetWebIdentityTokenCommand' }

    const result = await withStsTimeouts(stsClient, 50).send(command)

    expect(result).toEqual({ WebIdentityToken: WEB_IDENTITY_TOKEN })
    const [sentCommand, options] = stsClient.send.mock.calls[0]
    expect(sentCommand).toBe(command)
    expect(options.abortSignal).toBeInstanceOf(AbortSignal)
    expect(options.abortSignal.aborted).toBe(false)
    await vi.waitFor(() => expect(options.abortSignal.aborted).toBe(true))
  })

  test('stops waiting for the AWS session credentials when they take too long', async () => {
    const stsClient = {
      config: { credentials: vi.fn().mockReturnValue(never()) },
      send: vi.fn()
    }

    await expect(
      withStsTimeouts(stsClient, 10).config.credentials({ forceRefresh: true })
    ).rejects.toThrow(TimeoutError)
    expect(stsClient.config.credentials).toHaveBeenCalledWith({
      forceRefresh: true
    })
  })

  test('passes on the AWS session credentials when they come in time', async () => {
    const credentials = { expiration: new Date() }
    const stsClient = {
      config: { credentials: vi.fn().mockResolvedValue(credentials) },
      send: vi.fn()
    }

    await expect(
      withStsTimeouts(stsClient, 1000).config.credentials()
    ).resolves.toBe(credentials)
  })
})

describe('#createWebIdentityClientAssertion', () => {
  let provider

  beforeEach(() => {
    provider = {
      stsClient: { config: { credentials: vi.fn() }, send: vi.fn() },
      getCredentials: vi.fn().mockResolvedValue(WEB_IDENTITY_TOKEN)
    }
    WebIdentityTokenProvider.mockImplementation(function () {
      return provider
    })
  })

  test('makes no provider until the first token is needed, so the service starts without AWS', () => {
    createWebIdentityClientAssertion({
      audience: AUDIENCE,
      timeoutMilliseconds: 1000
    })

    expect(WebIdentityTokenProvider).not.toHaveBeenCalled()
  })

  test('gets the web identity token for the federated credential audience, with timeouts on STS', async () => {
    const originalStsClient = provider.stsClient
    const clientAssertion = createWebIdentityClientAssertion({
      audience: AUDIENCE,
      timeoutMilliseconds: 1000
    })

    await expect(clientAssertion()).resolves.toBe(WEB_IDENTITY_TOKEN)

    // It gets a new token a minute before the one it keeps expires
    expect(WebIdentityTokenProvider).toHaveBeenCalledWith({
      audience: [AUDIENCE],
      earlyRefreshMs: 60_000
    })
    expect(provider.stsClient).not.toBe(originalStsClient)
    // No logger: the library would log its error messages
    expect(provider.getCredentials).toHaveBeenCalledWith()
  })

  test('makes one provider and asks it each time, so it can keep the token until it expires', async () => {
    const clientAssertion = createWebIdentityClientAssertion({
      audience: AUDIENCE,
      timeoutMilliseconds: 1000
    })

    await clientAssertion()
    await clientAssertion()

    expect(WebIdentityTokenProvider).toHaveBeenCalledTimes(1)
    expect(provider.getCredentials).toHaveBeenCalledTimes(2)
  })

  test.each([
    [
      'an expired token, which the library gives back when STS fails',
      () => webIdentityToken(-1)
    ],
    ['no token', () => null]
  ])('gives null for %s, so it is never sent', async (_scenario, token) => {
    provider.getCredentials.mockResolvedValue(token())
    const clientAssertion = createWebIdentityClientAssertion({
      audience: AUDIENCE,
      timeoutMilliseconds: 1000
    })

    await expect(clientAssertion()).resolves.toBeNull()
  })

  test('stops waiting when STS takes too long', async () => {
    provider.getCredentials.mockReturnValue(never())
    const clientAssertion = createWebIdentityClientAssertion({
      audience: AUDIENCE,
      timeoutMilliseconds: 10
    })

    await expect(clientAssertion()).rejects.toThrow(TimeoutError)
  })
})

describe('#unexpiredToken', () => {
  const now = () => Date.now()

  test('gives a token that has not expired', () => {
    const token = webIdentityToken(60)

    expect(unexpiredToken(token, now)).toBe(token)
  })

  test.each([
    ['an expired token', webIdentityToken(-1)],
    [
      'a token with no expiry',
      `e30.${Buffer.from('{}').toString('base64url')}.signature`
    ],
    ['a token that is not a JWT', 'not-a-jwt'],
    ['a token whose payload is not JSON', 'e30.bm90IGpzb24.signature'],
    ['something that is not text', 42],
    ['nothing', undefined]
  ])('gives null for %s', (_scenario, token) => {
    expect(unexpiredToken(token, now)).toBeNull()
  })
})
