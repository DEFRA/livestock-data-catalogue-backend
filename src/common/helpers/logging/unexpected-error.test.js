import { logUnexpectedError } from './unexpected-error.js'

function requestWithLogger() {
  return { logger: { error: vi.fn() } }
}

describe('#logUnexpectedError', () => {
  test('logs the error’s code, such as a database error code, but not its message', () => {
    const request = requestWithLogger()
    const error = Object.assign(new Error('E11000 duplicate key: "Private"'), {
      name: 'MongoServerError',
      code: 11000
    })

    logUnexpectedError(request, error)

    const [fields, message] = request.logger.error.mock.calls[0]
    expect(message).toBe('Unexpected error')
    expect(fields.error).toEqual({
      type: 'MongoServerError',
      code: '11000',
      stack_trace: expect.stringMatching(/^\s+at /)
    })
    expect(JSON.stringify(fields)).not.toContain('Private')
  })

  test('logs an empty call stack for an error that has none', () => {
    const request = requestWithLogger()
    const error = new Error('No stack')
    error.stack = undefined

    logUnexpectedError(request, error)

    expect(request.logger.error.mock.calls[0][0].error).toEqual({
      type: 'Error',
      stack_trace: ''
    })
  })
})
