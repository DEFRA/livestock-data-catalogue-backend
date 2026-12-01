import { errorLogFields, logUnexpectedError } from './unexpected-error.js'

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

  test('never logs a line of the message, even one that looks like a call', () => {
    const request = requestWithLogger()
    const error = new Error(
      'First line\n    at Private Person Name (value.js:1:1)'
    )

    logUnexpectedError(request, error)

    const { stack_trace: stackTrace } =
      request.logger.error.mock.calls[0][0].error
    expect(stackTrace).toMatch(/^\s+at /)
    expect(stackTrace).not.toContain('Private')
  })

  test('logs no call stack when the message was changed after the stack was read', () => {
    const request = requestWithLogger()
    const error = new Error('Duplicate key\n    at Private Person Name (x:1:1)')
    expect(error.stack).toContain('Private')
    error.message = 'Shortened'

    logUnexpectedError(request, error)

    expect(request.logger.error.mock.calls[0][0].error.stack_trace).toBe('')
  })

  test('logs no call stack when the message was cut short after the stack was read', () => {
    const request = requestWithLogger()
    const error = new Error('Duplicate key for Private Person Name')
    expect(error.stack).toContain('Private')
    error.message = 'Duplicate key'

    logUnexpectedError(request, error)

    expect(request.logger.error.mock.calls[0][0].error.stack_trace).toBe('')
  })

  test.each([
    ['the name alone', 'TypeError\n    at check (file:///app/x.js:1:1)'],
    ['the name and ": "', 'TypeError: \n    at check (file:///app/x.js:1:1)']
  ])(
    'logs the call stack of an error with no message whose stack starts with %s',
    (_scenario, stack) => {
      const request = requestWithLogger()
      const error = new TypeError()
      error.stack = stack

      logUnexpectedError(request, error)

      expect(request.logger.error.mock.calls[0][0].error.stack_trace).toBe(
        '    at check (file:///app/x.js:1:1)'
      )
    }
  )

  test('logs the call stack of an error with no message', () => {
    const request = requestWithLogger()

    logUnexpectedError(request, new TypeError())

    expect(request.logger.error.mock.calls[0][0].error.stack_trace).toMatch(
      /^\s+at /
    )
  })

  test('logs an empty call stack for an error whose stack is not text', () => {
    const request = requestWithLogger()
    const error = new Error('Odd stack')
    error.stack = { lines: ['Private'] }

    logUnexpectedError(request, error)

    expect(request.logger.error.mock.calls[0][0].error.stack_trace).toBe('')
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

describe('#errorLogFields', () => {
  test.each([
    ['nothing', undefined, 'undefined'],
    ['null', null, 'object'],
    ['text', 'Example private value', 'string']
  ])(
    'gives only the type of %s thrown instead of an error, never its value',
    (_description, thrown, type) => {
      expect(errorLogFields(thrown)).toEqual({ type, stack_trace: '' })
    }
  )
})
