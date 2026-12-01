import { MongoServerError } from 'mongodb'

import { DUPLICATE_KEY_ERROR_CODE } from '#/common/constants/database.js'
import { isDuplicateKey } from '#/repositories/duplicate-keys.js'

describe('#isDuplicateKey', () => {
  test('recognises MongoDB refusing a value a unique index already holds', () => {
    const error = new MongoServerError({
      code: DUPLICATE_KEY_ERROR_CODE,
      errmsg: 'E11000 duplicate key error'
    })

    expect(isDuplicateKey(error)).toBe(true)
  })

  test('does not treat any other MongoDB error as a duplicate', () => {
    const error = new MongoServerError({ code: 50, errmsg: 'Time limit' })

    expect(isDuplicateKey(error)).toBe(false)
  })

  test('does not treat an error from elsewhere with the same code as a duplicate', () => {
    const error = Object.assign(new Error('Not from MongoDB'), {
      code: DUPLICATE_KEY_ERROR_CODE
    })

    expect(isDuplicateKey(error)).toBe(false)
  })
})
