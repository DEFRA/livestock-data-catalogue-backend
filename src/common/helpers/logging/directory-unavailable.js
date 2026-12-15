import { describeDirectoryFailure } from '#/clients/directory-failures.js'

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
