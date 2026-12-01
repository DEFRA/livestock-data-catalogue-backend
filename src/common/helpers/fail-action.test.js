import { failAction } from './fail-action.js'
import { NOT_A_WEB_ADDRESS } from '#/json-api/request-fields.js'

function validationFailure(source, details) {
  return {
    output: { payload: { validation: { source } } },
    details,
    message: '"titleName" with value "Private Name" fails to match the pattern'
  }
}

const USER_ID = '00000000-0000-4000-8000-000000000001'

function requestWithLogger() {
  return {
    auth: { credentials: { user: { id: USER_ID }, scope: [] } },
    logger: { warn: vi.fn() }
  }
}

describe('#failAction', () => {
  test('logs only the failing paths and types, never the value sent or the message from Joi', () => {
    const request = requestWithLogger()
    const error = validationFailure('payload', [
      {
        path: ['data', 'attributes', 'titleName'],
        type: 'string.pattern.base',
        message: '"titleName" with value "Private Name" fails to match',
        context: { value: 'Private Name' }
      }
    ])

    expect(() => failAction(request, {}, error)).toThrow()

    expect(request.logger.warn).toHaveBeenCalledWith(
      {
        event: {
          category: ['web'],
          type: ['denied'],
          outcome: 'failure',
          reason: 'ERR_VALIDATION_FAILED'
        },
        user: { id: USER_ID },
        validation: {
          source: 'payload',
          problems: [
            { path: 'data.attributes.titleName', type: 'string.pattern.base' }
          ]
        }
      },
      'Request validation failed'
    )
    expect(JSON.stringify(request.logger.warn.mock.calls)).not.toContain(
      'Private Name'
    )
  })

  test('does not log a path that holds a control character', () => {
    const request = requestWithLogger()
    const error = validationFailure('query', [
      { path: ['line\nbreak'], type: 'string.max' }
    ])

    expect(() => failAction(request, {}, error)).toThrow()

    expect(request.logger.warn.mock.calls[0][0].validation.problems).toEqual([
      { type: 'string.max' }
    ])
  })

  test('logs where an unknown member or query parameter was found, never the name the caller chose', () => {
    const request = requestWithLogger()
    const error = validationFailure('payload', [
      {
        path: ['data', 'attributes', 'Private Person Name'],
        type: 'object.unknown'
      },
      { path: ['Another Private Name'], type: 'object.unknown' }
    ])

    expect(() => failAction(request, {}, error)).toThrow()

    expect(request.logger.warn.mock.calls[0][0].validation.problems).toEqual([
      { path: 'data.attributes', type: 'object.unknown' },
      { type: 'object.unknown' }
    ])
    expect(JSON.stringify(request.logger.warn.mock.calls)).not.toContain(
      'Private'
    )
  })

  test('logs at most 10 problems, however many there are', () => {
    const request = requestWithLogger()
    const details = Array.from({ length: 30 }, (_, index) => ({
      path: ['data', `member${index}`],
      type: 'string.max'
    }))

    expect(() =>
      failAction(request, {}, validationFailure('payload', details))
    ).toThrow()

    expect(
      request.logger.warn.mock.calls[0][0].validation.problems
    ).toHaveLength(10)
  })

  test('answers with a JSON:API error, not the message from Joi', () => {
    const error = validationFailure('query', [
      { path: ['sort'], type: 'object.unknown' }
    ])

    expect(() => failAction(requestWithLogger(), {}, error)).toThrow(
      expect.objectContaining({
        output: expect.objectContaining({ statusCode: 400 }),
        data: {
          jsonApiErrors: [
            expect.objectContaining({
              code: 'INVALID_QUERY_PARAMETER',
              source: { parameter: 'sort' }
            })
          ]
        }
      })
    )
  })

  test.each([
    ['query', 400, 'INVALID_QUERY_PARAMETER'],
    ['payload', 400, 'INVALID_DOCUMENT'],
    ['headers', 400, 'INVALID_FORMAT'],
    ['params', 404, 'NOT_FOUND']
  ])(
    'answers a %s failure with no details with %i %s',
    (source, status, code) => {
      const error = validationFailure(source, undefined)

      expect(() => failAction(requestWithLogger(), {}, error)).toThrow(
        expect.objectContaining({
          output: expect.objectContaining({ statusCode: status }),
          data: { jsonApiErrors: [expect.objectContaining({ code })] }
        })
      )
    }
  )

  test.each([
    ['a missing member', 'any.required', 'REQUIRED'],
    ['text that is empty once trimmed', 'string.empty', 'REQUIRED'],
    ['text that is too long', 'string.max', 'TOO_LONG'],
    ['an address that is not a web address', NOT_A_WEB_ADDRESS, 'INVALID_URI'],
    ['text in the wrong format', 'string.pattern.base', 'INVALID_FORMAT']
  ])(
    'answers %s in the body with 400 %s, pointing at the member',
    (_description, type, code) => {
      const error = validationFailure('payload', [
        { path: ['data', 'attributes', 'name'], type }
      ])

      expect(() => failAction(requestWithLogger(), {}, error)).toThrow(
        expect.objectContaining({
          output: expect.objectContaining({ statusCode: 400 }),
          data: {
            jsonApiErrors: [
              expect.objectContaining({
                status: '400',
                code,
                source: { pointer: '/data/attributes/name' }
              })
            ]
          }
        })
      )
    }
  )
})
