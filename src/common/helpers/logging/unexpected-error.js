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
  request.logger.error({ error: errorLogFields(error) }, 'Unexpected error')
}

/**
 * The fields that describe an error in a log: its type, code and call
 * stack, never its message, which can hold values from the request or the
 * database, such as the value in a duplicate key error (threat model T35).
 * Something thrown that isn't an error gives only its type, never its value.
 * @param {unknown} error
 * @returns {{ type: string, stack_trace: string, code?: string }}
 */
export function errorLogFields(error) {
  if (!(error instanceof Error)) {
    return { type: typeof error, stack_trace: '' }
  }

  const errorFields = {
    type: error.name,
    stack_trace: callStackOf(error)
  }

  if (typeof error.code === 'string' || typeof error.code === 'number') {
    errorFields.code = String(error.code)
  }

  return errorFields
}

// A stack starts with "<name>: <message>", which can run over several
// lines, then one line for each call ("    at …"). That heading is cut off
// first, so no line of the message can pass for a call. If the stack doesn't
// start with this error's heading, followed by a new line, nothing is logged:
// its message was changed after the stack was read, or the stack came from
// another error. One case is left: a message of several lines cut, after the
// stack was read, to its own first lines, when the lines it lost look like
// calls. No code here changes an error's message.
function callStackOf(error) {
  if (typeof error.stack !== 'string') {
    return ''
  }

  // With no message, V8 writes the name alone, and some stack formatters
  // write it with ": " after it
  const headings = error.message
    ? [`${error.name}: ${error.message}`]
    : [`${error.name}: `, String(error.name)]
  const heading = headings.find((candidate) =>
    error.stack.startsWith(`${candidate}\n`)
  )

  if (heading === undefined) {
    return ''
  }

  return error.stack
    .slice(heading.length)
    .split('\n')
    .filter((line) => CALL_LINE_PATTERN.test(line))
    .join('\n')
}
