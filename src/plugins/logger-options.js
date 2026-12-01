import { ecsFormat } from '@elastic/ecs-pino-format'
import { config } from '#/config.js'
import { getTraceId } from '@defra/hapi-tracing'
import { wellFormedTraceId } from '#/common/helpers/logging/trace-id.js'

const logConfig = config.get('log')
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

/**
 * Where ECS log lines go: standard output, as hapi-pino uses by default,
 * shared by the application logger, the request logger and the audit
 * plugin, so their JSON lines never interleave (API, section 9; CDP's
 * auditing guide). Node writes to standard output synchronously when it's
 * a file or a pipe on Linux, as CDP runs the service, so each line is
 * written whole and none is lost when the process stops. With pino-pretty,
 * for local development only, its own transport writes the application
 * lines, and audit events keep the library's own destination.
 * @type {NodeJS.WriteStream | undefined}
 */
export const sharedLogDestination =
  logConfig.format === 'ecs' ? process.stdout : undefined

export const loggerOptions = {
  // hapi-pino's option: the destination its logger writes to
  ...(sharedLogDestination && { stream: sharedLogDestination }),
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
    const traceId = wellFormedTraceId(getTraceId())
    if (traceId) {
      mixinValues.trace = { id: traceId }
    }
    return mixinValues
  }
}
