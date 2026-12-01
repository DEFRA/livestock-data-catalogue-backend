/**
 * Logs an error the service didn't expect, such as a lost database
 * connection or a coding mistake, at `error`, once, where it's turned into
 * the 500 response. Only the error's type, code and call stack are logged:
 * its message can hold values from the request or the database, such as the
 * value in a duplicate key error (threat model T35).
 * @param {import('@hapi/hapi').Request} request
 * @param {Error & { code?: unknown }} error
 */
export function logUnexpectedError(request, error) {
  const errorFields = {
    type: error.name,
    stack_trace: callStackOf(error)
  }

  if (typeof error.code === 'string' || typeof error.code === 'number') {
    errorFields.code = String(error.code)
  }

  request.logger.error({ error: errorFields }, 'Unexpected error')
}

// A stack starts with the error's name and message, then one line for each
// call ("    at …"). Only the calls are kept.
function callStackOf(error) {
  return (error.stack ?? '')
    .split('\n')
    .filter((line) => line.trimStart().startsWith('at '))
    .join('\n')
}
