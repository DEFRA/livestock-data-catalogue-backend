import {
  isNotModified,
  matchingRevision,
  revisionMismatchError,
  withEntityTag
} from './entity-tags.js'

const USER_ID = '00000000-0000-4000-8000-000000000001'

function requestWith(ifMatch) {
  return {
    headers: ifMatch === undefined ? {} : { 'if-match': ifMatch },
    auth: { credentials: { user: { id: USER_ID } } },
    logger: { warn: vi.fn() }
  }
}

function errorsThrownBy(callback) {
  try {
    callback()
  } catch (error) {
    return { status: error.output.statusCode, errors: error.data.jsonApiErrors }
  }
  throw new Error('Nothing was thrown')
}

describe('#entity tags', () => {
  test('tags a response with its revision as a strong entity tag that never varies', () => {
    const response = { etag: vi.fn().mockReturnThis() }

    expect(withEntityTag(response, 7)).toBe(response)
    expect(response.etag).toHaveBeenCalledWith('7', { vary: false })
  })

  test('accepts If-Match holding the current revision', () => {
    expect(matchingRevision(requestWith('"7"'), 7)).toBe(7)
  })

  test('refuses a change without If-Match with 428 REVISION_REQUIRED', () => {
    const request = requestWith(undefined)

    const { status, errors } = errorsThrownBy(() =>
      matchingRevision(request, 7)
    )

    expect(status).toBe(428)
    expect(errors).toEqual([
      expect.objectContaining({ status: '428', code: 'REVISION_REQUIRED' })
    ])
    expect(request.logger.warn).not.toHaveBeenCalled()
  })

  test.each([
    ['an older revision', '"6"'],
    ['a later revision', '"8"'],
    ['a wildcard', '*'],
    ['a weak tag', 'W/"7"'],
    ['a list of tags', '"7", "8"'],
    ['a revision with a leading zero', '"07"'],
    ['a revision without quotes', '7'],
    ['an empty value', ''],
    ['other text', '"seven"']
  ])(
    'refuses If-Match holding %s with 412 REVISION_MISMATCH',
    (_description, ifMatch) => {
      const { status, errors } = errorsThrownBy(() =>
        matchingRevision(requestWith(ifMatch), 7)
      )

      expect(status).toBe(412)
      expect(errors).toEqual([
        expect.objectContaining({ status: '412', code: 'REVISION_MISMATCH' })
      ])
    }
  )

  test('logs a refused revision as a security event, with the user’s ID and never the header', () => {
    const request = requestWith('"6"')

    errorsThrownBy(() => matchingRevision(request, 7))

    expect(request.logger.warn).toHaveBeenCalledTimes(1)
    const [logObject, message] = request.logger.warn.mock.calls[0]
    expect(logObject).toEqual({
      event: {
        category: ['web'],
        type: ['denied'],
        outcome: 'failure',
        reason: 'ERR_REVISION_MISMATCH'
      },
      user: { id: USER_ID }
    })
    expect(message).toBe(
      'A change was refused because it was made against an old revision'
    )
  })

  test('builds the error for a change someone else saved first', () => {
    const request = requestWith('"7"')

    const error = revisionMismatchError(request)

    expect(error.output.statusCode).toBe(412)
    expect(error.data.jsonApiErrors[0].code).toBe('REVISION_MISMATCH')
    expect(request.logger.warn).toHaveBeenCalledTimes(1)
  })

  describe('isNotModified', () => {
    test.each([
      ['the current revision', '"1"', true],
      ['a list holding the current revision', '"0", "1"', true],
      ['an old revision', '"2"', false],
      ['a weak tag, which Hapi never matches here', 'W/"1"', false],
      ['a wildcard', '*', false],
      ['a revision without quotes', '1', false]
    ])(
      'with If-None-Match holding %s: %s',
      (_scenario, ifNoneMatch, notModified) => {
        const request = { headers: { 'if-none-match': ifNoneMatch } }

        expect(isNotModified(request, 1)).toBe(notModified)
      }
    )

    test('without If-None-Match: false', () => {
      expect(isNotModified({ headers: {} }, 1)).toBe(false)
    })
  })
})
