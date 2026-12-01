import { MongoServerError } from 'mongodb'

import { DUPLICATE_KEY_ERROR_CODE } from '#/common/constants/database.js'

/**
 * Whether MongoDB refused a write because a unique index already holds the
 * value, such as a name in use ignoring case (rules, section 5.2).
 * @param {unknown} error
 * @returns {boolean}
 */
export function isDuplicateKey(error) {
  return (
    error instanceof MongoServerError && error.code === DUPLICATE_KEY_ERROR_CODE
  )
}
