// CDP's request IDs are short tokens. The ID comes from a request header, so
// anything else is never logged: a caller can't put text in every log line.
const TRACE_ID_PATTERN = /^[\w-]{1,64}$/

/**
 * The request ID if it's well formed, otherwise nothing.
 * @param {unknown} traceId
 * @returns {string | undefined}
 */
export function wellFormedTraceId(traceId) {
  return typeof traceId === 'string' && TRACE_ID_PATTERN.test(traceId)
    ? traceId
    : undefined
}
