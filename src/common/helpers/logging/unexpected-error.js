/**
 * Logs an error the service didn't expect, such as a lost database
 * connection or a coding mistake, at `error`, once, where it's turned into
 * the 500 response. Only the error's type, code and call stack are logged:
 * its message can hold values from the request or the database, such as the
 * value in a duplicate key error (threat model T35).
 * @param {import('@hapi/hapi').Request} request
 * @param {Error & { code?: unknown }} error
 */
const CALL_LINE_PATTERN = /^\s+at \S/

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

// A stack starts with the error's name and message, which can run over
// several lines, then one line for each call ("    at …"). The message's
// lines are skipped first, so none can pass for a call, then only the calls
// are kept.
function callStackOf(error) {
  if (typeof error.stack !== 'string') {
    return ''
  }

  const message = typeof error.message === 'string' ? error.message : ''
  const messageLines = message.split('\n').length

  return error.stack
    .split('\n')
    .slice(messageLines)
    .filter((line) => CALL_LINE_PATTERN.test(line))
    .join('\n')
}
