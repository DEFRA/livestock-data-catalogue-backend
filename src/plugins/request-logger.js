import hapiPino from 'hapi-pino'

import { config } from '#/config.js'
import { httpStatus } from '#/common/constants/http-status.js'
import { logSecurityEvent } from '#/common/helpers/logging/security-event.js'
import { wellFormedTraceId } from '#/common/helpers/logging/trace-id.js'
import { loggerOptions } from './logger-options.js'

const NANOSECONDS_IN_A_MILLISECOND = 1_000_000
const TRACING_HEADER = config.get('tracing.header')

/**
 * Logs every request once it's answered, with fixed fields only: the method,
 * the route's path template (never the address or query string, which can
 * hold search words), the status and the time taken (API, section 9). A
 * refused role is also logged as a security event.
 */
export const requestLogger = {
  plugin: {
    name: 'request-logger',
    register: async (server) => {
      await server.register({ plugin: hapiPino, options: loggerOptions })
      server.events.on('response', logResponse)
    }
  }
}

function logResponse(request) {
  const response = request.response
  const statusCode = response.isBoom
    ? response.output.statusCode
    : response.statusCode

  // Every 403 is a security event: a role or object refused (FORBIDDEN, and
  // codes such as DATA_STEWARD_ONLY), or a change the API never allows (such
  // as READ_ONLY), which only a tampered request sends
  if (statusCode === httpStatus.forbidden) {
    logSecurityEvent(request, {
      reason: response.source?.errors?.[0]?.code ?? 'FORBIDDEN',
      message: 'Access refused'
    })
  }

  const { received, responded, completed } = request.info
  const logObject = {
    http: {
      request: { method: request.method.toUpperCase() },
      response: { status_code: statusCode }
    },
    url: { path: request.route.path },
    event: {
      duration: Math.round(
        ((completed ?? responded) - received) * NANOSECONDS_IN_A_MILLISECOND
      )
    }
  }

  // The request's trace ID isn't available here from @defra/hapi-tracing,
  // which only holds it during the request's lifecycle, so it's read from
  // the header and logged only if it's well formed
  const traceId = wellFormedTraceId(request.headers[TRACING_HEADER])
  if (traceId) {
    logObject.trace = { id: traceId }
  }

  request.logger.info(logObject, 'Request completed')
}
