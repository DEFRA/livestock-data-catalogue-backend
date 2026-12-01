import { ReadPreference } from 'mongodb'

import {
  CASE_INSENSITIVE_COLLATION,
  sortOrder
} from '#/common/constants/database.js'
import { config } from '#/config.js'

/**
 * Options for a MongoDB operation, with `maxTimeMS`, so a slow query fails
 * rather than ties up the service.
 * @param {object} [options]
 * @returns {object}
 */
export function queryOptions(options = {}) {
  return {
    ...options,
    maxTimeMS: config.get('mongo.queryTimeoutMilliseconds')
  }
}

/**
 * Options for reading the record a change is checked against, such as its
 * revision: from the primary, as the change itself is written, so a
 * secondary that's behind can't give an old revision or miss a record that
 * was just added.
 * @param {object} [options]
 * @returns {object}
 */
export function primaryQueryOptions(options = {}) {
  return queryOptions({ ...options, readPreference: ReadPreference.PRIMARY })
}

/**
 * Options for an operation that compares text ignoring case, such as
 * checking a name is unique.
 * @param {object} [options]
 * @returns {object}
 */
export function caseInsensitiveQueryOptions(options = {}) {
  return queryOptions({
    ...options,
    collation: { ...CASE_INSENSITIVE_COLLATION }
  })
}

/**
 * Options for a list sorted by a title or name, A to Z unless asked
 * otherwise. Titles and names are unique ignoring case, so the sort needs
 * no other field, and the case-insensitive index on the field serves it.
 * @param {string} field such as `titleName` or `name`
 * @param {object} [options]
 * @param {1 | -1} [direction]
 * @returns {object}
 */
export function sortedByTitleOptions(
  field,
  options = {},
  direction = sortOrder.ascending
) {
  return caseInsensitiveQueryOptions({
    ...options,
    sort: { [field]: direction }
  })
}
