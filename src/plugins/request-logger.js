import hapiPino from 'hapi-pino'

import { config } from '#/config.js'
import { httpStatus } from '#/common/constants/http-status.js'
import { logSecurityEvent } from '#/common/helpers/logging/security-event.js'
import { wellFormedTraceId } from '#/common/helpers/logging/trace-id.js'
import { loggerOptions } from './logger-options.js'

const NANOSECONDS_IN_A_MILLISECOND = 1_000_000
const TRACING_HEADER = config.get('tracing.header')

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

  const traceId = wellFormedTraceId(request.headers[TRACING_HEADER])
  if (traceId) {
    logObject.trace = { id: traceId }
  }

  request.logger.info(logObject, 'Request completed')
}
