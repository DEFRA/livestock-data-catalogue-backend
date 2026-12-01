import {
  DirectoryUnavailableError,
  describeDirectoryFailure,
  directoryFailures
} from '#/clients/directory-failures.js'

describe('#DirectoryUnavailableError', () => {
  test('carries its reason code, status and cause', () => {
    const cause = new Error('fetch failed')

    const error = new DirectoryUnavailableError(
      directoryFailures.graphRefused,
      { status: 503, cause }
    )

    expect(error).toMatchObject({
      name: 'DirectoryUnavailableError',
      code: 'ERR_GRAPH_REFUSED',
      status: 503,
      cause
    })
    expect(error.message).toBe('Microsoft Entra ID could not be used')
  })

  test.each([
    ['an OAuth error code', 'invalid_grant', 'invalid_grant'],
    ['text with spaces', 'not a code', undefined],
    ['text with capitals', 'Invalid_Grant', undefined],
    ['anything but text', 42, undefined],
    ['a very long code', 'a'.repeat(65), undefined]
  ])(
    "keeps Entra ID's error code only when it's %s",
    (_scenario, value, kept) => {
      const error = new DirectoryUnavailableError(
        directoryFailures.tokenExchangeRefused,
        { entraError: value }
      )

      expect(error.entraError).toBe(kept)
    }
  )
})

describe('#describeDirectoryFailure', () => {
  test('gives the reason, the HTTP status and the Entra ID error code', () => {
    const error = new DirectoryUnavailableError(
      directoryFailures.tokenExchangeRefused,
      { status: 400, entraError: 'invalid_grant' }
    )

    expect(describeDirectoryFailure(error)).toEqual({
      event: { reason: 'ERR_TOKEN_EXCHANGE_REFUSED' },
      http: { response: { status_code: 400 } },
      error: { code: 'invalid_grant' }
    })
  })

  test.each([
    ['on the cause', { code: 'ECONNREFUSED' }],
    ['on the cause of the cause', { cause: { code: 'UND_ERR_SOCKET' } }]
  ])('gives a network error code found %s', (_scenario, cause) => {
    const error = new DirectoryUnavailableError(
      directoryFailures.graphUnreachable,
      { cause }
    )

    expect(describeDirectoryFailure(error).error.code).toMatch(/^[A-Z_]+$/)
  })

  test('gives only the reason when there is nothing else, and never a message', () => {
    const error = new DirectoryUnavailableError(
      directoryFailures.graphTimedOut,
      { cause: { code: 'not a code: https://graph.microsoft.com/v1.0/users' } }
    )

    expect(describeDirectoryFailure(error)).toEqual({
      event: { reason: 'ERR_GRAPH_TIMEOUT' }
    })
  })
})
