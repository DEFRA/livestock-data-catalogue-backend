import { describeDirectoryFailure } from '#/clients/directory-failures.js'

/**
 * Logs at `error` that Microsoft Entra ID or Microsoft Graph couldn't be
 * used, with only the reason code, the HTTP status and an error code
 * (threat model T35): never an address, which can hold search words, a
 * token, a message or anything about a person. Who asked is not logged: a
 * user's Entra Object ID goes in security events only (BQ25).
 * @param {import('@hapi/hapi').Request} request
 * @param {import('#/clients/directory-failures.js').DirectoryUnavailableError} error
 */
export function logDirectoryUnavailable(request, error) {
  const { event, ...details } = describeDirectoryFailure(error)

  request.logger.error(
    {
      event: {
        category: ['web'],
        type: ['error'],
        action: 'microsoft-graph-request',
        outcome: 'failure',
        ...event
      },
      ...details
    },
    'Microsoft Entra ID could not be used'
  )
}
