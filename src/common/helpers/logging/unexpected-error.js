const CALL_LINE_PATTERN = /^\s+at \S/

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

// A stack starts with "<name>: <message>", which can run over several
// lines, then one line for each call ("    at …"). That heading is cut off
// first, so no line of the message can pass for a call. If the stack
// doesn't start with this error's heading (its message was changed after
// the stack was made, or it came from another error), nothing is logged.
function callStackOf(error) {
  if (typeof error.stack !== 'string') {
    return ''
  }

  const heading = error.message
    ? `${error.name}: ${error.message}`
    : String(error.name)

  if (!error.stack.startsWith(heading)) {
    return ''
  }

  return error.stack
    .slice(heading.length)
    .split('\n')
    .filter((line) => CALL_LINE_PATTERN.test(line))
    .join('\n')
}
