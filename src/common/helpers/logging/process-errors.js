import { errorLogFields } from '#/common/helpers/logging/unexpected-error.js'

export function logStartUpFailure(logger, error) {
  logger.fatal({ error: errorLogFields(error) }, 'The service failed to start')
}

export function logUnhandledRejection(logger, error) {
  logger.error({ error: errorLogFields(error) }, 'Unhandled rejection')
}
