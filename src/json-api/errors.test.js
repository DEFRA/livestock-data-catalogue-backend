import { httpStatus } from '#/common/constants/http-status.js'

import { errorObject } from './errors.js'

describe('#errorObject', () => {
  test('refuses a code the service does not define', () => {
    expect(() => errorObject('NOT_A_CODE')).toThrow(
      'Unknown error code: NOT_A_CODE'
    )
  })
})

describe('#errorObject with another status', () => {
  test('answers IDENTIFIER_IS_GENERATED with 409 for a change, as the rules say', () => {
    expect(
      errorObject('IDENTIFIER_IS_GENERATED', { status: httpStatus.conflict })
        .status
    ).toBe('409')
  })

  test('refuses a status a code is never answered with', () => {
    expect(() =>
      errorObject('NOT_FOUND', { status: httpStatus.conflict })
    ).toThrow('NOT_FOUND is never answered with 409')
  })
})
