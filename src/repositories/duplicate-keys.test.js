import { MongoServerError } from 'mongodb'

import { DUPLICATE_KEY_ERROR_CODE } from '#/common/constants/database.js'
import {
  isDuplicateKey,
  isDuplicateKeyOn
} from '#/repositories/duplicate-keys.js'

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

  test('says which unique index refused the value', () => {
    const error = new MongoServerError({
      code: DUPLICATE_KEY_ERROR_CODE,
      errmsg: 'E11000 duplicate key error',
      keyPattern: { name: 1 }
    })

    expect(isDuplicateKeyOn(error, 'name')).toBe(true)
    expect(isDuplicateKeyOn(error, 'code')).toBe(false)
  })

  test('does not say a duplicate is on a field when MongoDB does not name the index', () => {
    const error = new MongoServerError({
      code: DUPLICATE_KEY_ERROR_CODE,
      errmsg: 'E11000 duplicate key error'
    })

    expect(isDuplicateKeyOn(error, 'name')).toBe(false)
  })

  test('does not treat an error from elsewhere with the same code as a duplicate', () => {
    const error = Object.assign(new Error('Not from MongoDB'), {
      code: DUPLICATE_KEY_ERROR_CODE
    })

    expect(isDuplicateKey(error)).toBe(false)
  })
})
