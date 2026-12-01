import { ecsFormat } from '@elastic/ecs-pino-format'
import { config } from '#/config.js'
import { getTraceId } from '@defra/hapi-tracing'

const logConfig = config.get('log')
// CDP's request IDs are short tokens. The ID comes from a request header, so
// anything else is not logged: a caller can't put text in every log line.
const TRACE_ID_PATTERN = /^[\w-]{1,64}$/
const serviceName = config.get('serviceName')
const serviceVersion = config.get('serviceVersion')

const formatters = {
  ecs: {
    ...ecsFormat({
      serviceVersion,
      serviceName
    })
  },
  'pino-pretty': { transport: { target: 'pino-pretty' } }
}

export const loggerOptions = {
  enabled: logConfig.isEnabled,
  ignorePaths: ['/health'],
  // The request logger writes its own line for each request, with fixed
  // fields. hapi-pino's would hold the address with its query string.
  logRequestComplete: false,
  // hapi-pino would otherwise add the whole request, with its query values,
  // to every line a request logs
  getChildBindings: () => ({}),
  redact: {
    paths: logConfig.redact,
    remove: true
  },
  level: logConfig.level,
  ...formatters[logConfig.format],
  nesting: true,
  mixin() {
    const mixinValues = {}
    const traceId = getTraceId()
    if (typeof traceId === 'string' && TRACE_ID_PATTERN.test(traceId)) {
      mixinValues.trace = { id: traceId }
    }
    return mixinValues
  }
}
