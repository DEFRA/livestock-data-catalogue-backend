import { errorObject } from './errors.js'

describe('#errorObject', () => {
  test('refuses a code the service does not define', () => {
    expect(() => errorObject('NOT_A_CODE')).toThrow(
      'Unknown error code: NOT_A_CODE'
    )
  })
})
