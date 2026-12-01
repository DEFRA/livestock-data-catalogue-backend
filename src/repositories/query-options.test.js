import { ReadPreference } from 'mongodb'

import {
  CASE_INSENSITIVE_COLLATION,
  sortOrder
} from '#/common/constants/database.js'
import {
  caseInsensitiveQueryOptions,
  primaryQueryOptions,
  queryOptions,
  sortedByTitleOptions
} from '#/repositories/query-options.js'

describe('#query options', () => {
  afterEach(() => {
    vi.unstubAllEnvs()
    vi.resetModules()
  })

  test('limits every query to MONGO_QUERY_TIMEOUT_MILLISECONDS, 5 seconds by default', () => {
    expect(queryOptions()).toEqual({ maxTimeMS: 5000 })
  })

  test('keeps the other options it is given, and always sets the time limit', () => {
    expect(queryOptions({ limit: 10, maxTimeMS: 999999 })).toEqual({
      limit: 10,
      maxTimeMS: 5000
    })
  })

  test('reads the time limit from MONGO_QUERY_TIMEOUT_MILLISECONDS', async () => {
    vi.resetModules()
    vi.stubEnv('MONGO_QUERY_TIMEOUT_MILLISECONDS', '1500')
    const { queryOptions: optionsWithSetting } =
      await import('#/repositories/query-options.js')

    expect(optionsWithSetting()).toEqual({ maxTimeMS: 1500 })
  })

  test.each(['0', '-1', '5000ms', '2.5'])(
    'refuses to start when MONGO_QUERY_TIMEOUT_MILLISECONDS is %j',
    async (value) => {
      vi.resetModules()
      vi.stubEnv('MONGO_QUERY_TIMEOUT_MILLISECONDS', value)

      await expect(import('#/config.js')).rejects.toThrow(
        'must be a whole number of 1 or more'
      )
    }
  )

  test('reads a record a change is checked against from the primary, with the time limit', () => {
    expect(primaryQueryOptions({ projection: { name: 1 } })).toEqual({
      projection: { name: 1 },
      readPreference: ReadPreference.PRIMARY,
      maxTimeMS: 5000
    })
  })

  test('compares text ignoring case and keeping accents different', () => {
    expect(CASE_INSENSITIVE_COLLATION).toEqual({ locale: 'en', strength: 2 })
    expect(caseInsensitiveQueryOptions({ limit: 1 })).toEqual({
      limit: 1,
      collation: { locale: 'en', strength: 2 },
      maxTimeMS: 5000
    })
  })

  test('gives each query its own copy of the collation, so none can change it for the others', () => {
    const options = caseInsensitiveQueryOptions()

    expect(options.collation).not.toBe(CASE_INSENSITIVE_COLLATION)
    expect(Object.isFrozen(CASE_INSENSITIVE_COLLATION)).toBe(true)
  })

  test('sorts by title A to Z with the case-insensitive collation, so the title index serves the sort', () => {
    expect(sortedByTitleOptions('titleName', { limit: 20 })).toEqual({
      limit: 20,
      sort: { titleName: 1 },
      collation: { locale: 'en', strength: 2 },
      maxTimeMS: 5000
    })
  })

  test('sorts by name Z to A when asked', () => {
    expect(sortedByTitleOptions('name', {}, sortOrder.descending).sort).toEqual(
      { name: -1 }
    )
  })
})
