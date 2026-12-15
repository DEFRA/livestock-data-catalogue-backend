import { MongoServerError } from 'mongodb'

import { DUPLICATE_KEY_ERROR_CODE } from '#/common/constants/database.js'

export function isDuplicateKey(error) {
  return (
    error instanceof MongoServerError && error.code === DUPLICATE_KEY_ERROR_CODE
  )
}

export function isDuplicateKeyOn(error, fieldName) {
  return (
    isDuplicateKey(error) && Object.hasOwn(error.keyPattern ?? {}, fieldName)
  )
}
