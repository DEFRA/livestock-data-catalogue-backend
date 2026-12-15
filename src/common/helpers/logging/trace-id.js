const TRACE_ID_PATTERN = /^[\w-]{1,64}$/

export function wellFormedTraceId(traceId) {
  return typeof traceId === 'string' && TRACE_ID_PATTERN.test(traceId)
    ? traceId
    : undefined
}
