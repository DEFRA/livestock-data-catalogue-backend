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

/**
 * Whether MongoDB refused a write because the unique index on this field
 * already holds the value, so a refusal by any other unique index added
 * later is never reported as this one.
 * @param {unknown} error
 * @param {string} fieldName such as `name`
 * @returns {boolean}
 */
export function isDuplicateKeyOn(error, fieldName) {
  return (
    isDuplicateKey(error) && Object.hasOwn(error.keyPattern ?? {}, fieldName)
  )
}
