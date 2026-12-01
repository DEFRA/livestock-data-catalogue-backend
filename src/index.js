import process from 'node:process'

import { createLogger } from '#/common/helpers/logging/logger.js'
import {
  logStartUpFailure,
  logUnhandledRejection
} from '#/common/helpers/logging/process-errors.js'
import { startServer } from '#/common/helpers/start-server.js'

const logger = createLogger()

process.on('unhandledRejection', (error) => {
  logUnhandledRejection(logger, error)
  process.exitCode = 1
})

try {
  await startServer()
} catch (error) {
  logStartUpFailure(logger, error)
  // Stops the process with code 1, as an uncaught error does, without
  // printing the original error: its message and details can hold values
  // from the database (threat model T35)
  throw new Error('The service failed to start: see the log for why')
}
