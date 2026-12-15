import { ReadPreference } from 'mongodb'

import {
  CASE_INSENSITIVE_COLLATION,
  sortOrder
} from '#/common/constants/database.js'
import { config } from '#/config.js'

export function queryOptions(options = {}) {
  return {
    ...options,
    maxTimeMS: config.get('mongo.queryTimeoutMilliseconds')
  }
}

export function primaryQueryOptions(options = {}) {
  return queryOptions({ ...options, readPreference: ReadPreference.PRIMARY })
}

export function caseInsensitiveQueryOptions(options = {}) {
  return queryOptions({
    ...options,
    collation: { ...CASE_INSENSITIVE_COLLATION }
  })
}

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
