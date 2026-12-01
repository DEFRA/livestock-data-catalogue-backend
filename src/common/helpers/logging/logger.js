import { pino } from 'pino'

import {
  loggerOptions,
  sharedLogDestination
} from '#/plugins/logger-options.js'

const logger = pino(loggerOptions, sharedLogDestination)

export function createLogger() {
  return logger
}
