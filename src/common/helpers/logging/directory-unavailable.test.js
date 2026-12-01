import {
  DirectoryUnavailableError,
  directoryFailures
} from '#/clients/directory-failures.js'
import { logDirectoryUnavailable } from '#/common/helpers/logging/directory-unavailable.js'

describe('#logDirectoryUnavailable', () => {
  test('logs the reason, status and error code at error, and nothing about who asked', () => {
    const request = {
      logger: { error: vi.fn() },
      auth: {
        credentials: { user: { id: '00000000-0000-4000-8000-000000000001' } }
      }
    }
    const error = new DirectoryUnavailableError(
      directoryFailures.tokenExchangeRefused,
      { status: 400, entraError: 'invalid_grant' }
    )

    logDirectoryUnavailable(request, error)

    expect(request.logger.error).toHaveBeenCalledWith(
      {
        event: {
          category: ['web'],
          type: ['error'],
          action: 'microsoft-graph-request',
          outcome: 'failure',
          reason: 'ERR_TOKEN_EXCHANGE_REFUSED'
        },
        http: { response: { status_code: 400 } },
        error: { code: 'invalid_grant' }
      },
      'Microsoft Entra ID could not be used'
    )
  })
})
