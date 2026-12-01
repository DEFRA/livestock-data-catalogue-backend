import { createExpiringCache } from '#/common/helpers/expiring-cache.js'

const ONE_MINUTE = 60_000

describe('#createExpiringCache', () => {
  let time
  const now = () => time

  beforeEach(() => {
    time = 1_000_000
  })

  test('gives back a value until it expires', () => {
    const cache = createExpiringCache({ maxEntries: 10, now })

    cache.set('a', 'first', ONE_MINUTE)

    expect(cache.get('a')).toBe('first')
    time += ONE_MINUTE - 1
    expect(cache.get('a')).toBe('first')
  })

  test('forgets a value once it expires', () => {
    const cache = createExpiringCache({ maxEntries: 10, now })
    cache.set('a', 'first', ONE_MINUTE)

    time += ONE_MINUTE

    expect(cache.get('a')).toBeUndefined()
    expect(cache.size()).toBe(0)
  })

  test('gives nothing for a key it never held', () => {
    const cache = createExpiringCache({ maxEntries: 10, now })

    expect(cache.get('missing')).toBeUndefined()
  })

  test('replaces a value, with its new lifetime', () => {
    const cache = createExpiringCache({ maxEntries: 10, now })
    cache.set('a', 'first', ONE_MINUTE)

    time += ONE_MINUTE / 2
    cache.set('a', 'second', ONE_MINUTE)
    time += ONE_MINUTE / 2

    expect(cache.get('a')).toBe('second')
    expect(cache.size()).toBe(1)
  })

  test('forgets a value it is told to', () => {
    const cache = createExpiringCache({ maxEntries: 10, now })
    cache.set('a', 'first', ONE_MINUTE)

    cache.delete('a')

    expect(cache.get('a')).toBeUndefined()
  })

  test('never holds more than its maximum, dropping the oldest first', () => {
    const cache = createExpiringCache({ maxEntries: 3, now })

    for (const key of ['a', 'b', 'c', 'd', 'e']) {
      cache.set(key, key.toUpperCase(), ONE_MINUTE)
    }

    expect(cache.size()).toBe(3)
    expect(cache.get('a')).toBeUndefined()
    expect(cache.get('b')).toBeUndefined()
    expect(['c', 'd', 'e'].map((key) => cache.get(key))).toEqual([
      'C',
      'D',
      'E'
    ])
  })

  test('drops expired values before the oldest one that is still current, when it is full', () => {
    const cache = createExpiringCache({ maxEntries: 3, now })
    cache.set('long', 'kept', ONE_MINUTE * 10)
    cache.set('short', 'expires', ONE_MINUTE)
    cache.set('other', 'kept too', ONE_MINUTE * 10)

    time += ONE_MINUTE
    cache.set('new', 'added', ONE_MINUTE)

    expect(cache.size()).toBe(3)
    expect(cache.get('long')).toBe('kept')
    expect(cache.get('other')).toBe('kept too')
    expect(cache.get('new')).toBe('added')
  })

  test.each([0, -1, 1.5, Number.NaN])(
    'refuses a maximum of %s entries',
    (maxEntries) => {
      expect(() => createExpiringCache({ maxEntries, now })).toThrow(TypeError)
    }
  )
})
