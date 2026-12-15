const CALL_LINE_PATTERN = /^\s+at \S/

export function logUnexpectedError(request, error) {
  request.logger.error({ error: errorLogFields(error) }, 'Unexpected error')
}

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

function callStackOf(error) {
  if (typeof error.stack !== 'string') {
    return ''
  }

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
