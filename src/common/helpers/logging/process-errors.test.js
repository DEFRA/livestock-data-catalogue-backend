import { MongoServerError } from 'mongodb'

import {
  logStartUpFailure,
  logUnhandledRejection
} from '#/common/helpers/logging/process-errors.js'

const PRIVATE_VALUE = 'Example private title'

function duplicateKeyError() {
  return new MongoServerError({
    message: `E11000 duplicate key error dup key: { titleName: "${PRIVATE_VALUE}" }`,
    code: 11000,
    codeName: 'DuplicateKey',
    keyValue: { titleName: PRIVATE_VALUE }
  })
}

describe('#errors that reach the process', () => {
  let logger

  beforeEach(() => {
    logger = { fatal: vi.fn(), error: vi.fn() }
  })

  test('logs why the service failed to start, with the error’s type and code but never its message or the database value in it', () => {
    logStartUpFailure(logger, duplicateKeyError())

    expect(logger.fatal).toHaveBeenCalledWith(
      {
        error: expect.objectContaining({
          type: 'MongoServerError',
          code: '11000'
        })
      },
      'The service failed to start'
    )
    expect(JSON.stringify(logger.fatal.mock.calls)).not.toContain(PRIVATE_VALUE)
  })

  test('logs an unhandled rejection without the error’s message', () => {
    logUnhandledRejection(logger, duplicateKeyError())

    expect(logger.error).toHaveBeenCalledWith(
      { error: expect.objectContaining({ type: 'MongoServerError' }) },
      'Unhandled rejection'
    )
    expect(JSON.stringify(logger.error.mock.calls)).not.toContain(PRIVATE_VALUE)
  })

  test('logs only the type of a rejection that is not an error, never its value', () => {
    logUnhandledRejection(logger, PRIVATE_VALUE)

    expect(logger.error).toHaveBeenCalledWith(
      { error: { type: 'string', stack_trace: '' } },
      'Unhandled rejection'
    )
  })
})
