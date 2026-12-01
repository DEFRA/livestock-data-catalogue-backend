import { errorLogFields } from '#/common/helpers/logging/unexpected-error.js'

// Errors that reach the process itself, outside any request. Like every
// other error, only their type, code and call stack are logged, never their
// message or details, which can hold values from the database, such as the
// value in a duplicate key error (threat model T35).

function describe(error) {
  return error instanceof Error
    ? errorLogFields(error)
    : { type: typeof error, stack_trace: '' }
}

/**
 * Logs why the service failed to start, at `fatal`.
 * @param {{ fatal: Function }} logger
 * @param {unknown} error
 */
export function logStartUpFailure(logger, error) {
  logger.fatal({ error: describe(error) }, 'The service failed to start')
}

/**
 * Logs a promise rejection nothing handled, at `error`.
 * @param {{ error: Function }} logger
 * @param {unknown} error
 */
export function logUnhandledRejection(logger, error) {
  logger.error({ error: describe(error) }, 'Unhandled rejection')
}
