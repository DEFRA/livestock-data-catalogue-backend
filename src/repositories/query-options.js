import { config } from '#/config.js'

// Compares text ignoring case, and keeps accents different (data model,
// section 4). MongoDB uses a collation index only when the operation names
// the same collation, so every query that checks a name ignoring case, and
// every sort by title or name, uses this one.
export const CASE_INSENSITIVE_COLLATION = Object.freeze({
  locale: 'en',
  strength: 2
})

export const sortOrder = Object.freeze({ ascending: 1, descending: -1 })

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
