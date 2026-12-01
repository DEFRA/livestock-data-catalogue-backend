/**
 * An in-memory cache whose entries expire, and which never holds more than
 * `maxEntries`. When it's full, expired entries are dropped first, then the
 * oldest, so memory stays bounded however many keys are used. Nothing in it
 * is ever logged or written anywhere.
 * @param {{ maxEntries: number, now: () => number }} options `now` gives the
 *   time in milliseconds, such as `Date.now`
 */
export function createExpiringCache({ maxEntries, now }) {
  if (!Number.isInteger(maxEntries) || maxEntries < 1) {
    throw new TypeError('A cache must hold at least one entry')
  }

  const entries = new Map()

  function isExpired(entry) {
    return entry.expiresAt <= now()
  }

  function makeRoom() {
    for (const [key, entry] of entries) {
      if (isExpired(entry)) {
        entries.delete(key)
      }
    }

    if (entries.size >= maxEntries) {
      // A Map keeps the order keys were added, so the first is the oldest
      entries.delete(entries.keys().next().value)
    }
  }

  return {
    /**
     * The value for this key, or `undefined` if there's none or it has
     * expired.
     * @param {string} key
     */
    get(key) {
      const entry = entries.get(key)

      if (!entry) {
        return undefined
      }

      if (isExpired(entry)) {
        entries.delete(key)
        return undefined
      }

      return entry.value
    },

    /**
     * Keeps a value for this key for a time, replacing any it had.
     * @param {string} key
     * @param {unknown} value
     * @param {number} lifetimeMilliseconds
     */
    set(key, value, lifetimeMilliseconds) {
      entries.delete(key)

      if (entries.size >= maxEntries) {
        makeRoom()
      }

      entries.set(key, { value, expiresAt: now() + lifetimeMilliseconds })
    },

    /**
     * Forgets the value for this key.
     * @param {string} key
     */
    delete(key) {
      entries.delete(key)
    },

    /**
     * How many entries it holds, including any that have expired but
     * haven't been dropped yet.
     * @returns {number}
     */
    size() {
      return entries.size
    }
  }
}
