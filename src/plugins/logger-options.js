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

export const sharedLogDestination =
  logConfig.format === 'ecs' ? process.stdout : undefined

export const loggerOptions = {
  ...(sharedLogDestination && { stream: sharedLogDestination }),
  enabled: logConfig.isEnabled,
  ignorePaths: ['/health'],
  logRequestComplete: false,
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
