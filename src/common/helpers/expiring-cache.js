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
      entries.delete(entries.keys().next().value)
    }
  }

  return {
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

    set(key, value, lifetimeMilliseconds) {
      entries.delete(key)

      if (entries.size >= maxEntries) {
        makeRoom()
      }

      entries.set(key, { value, expiresAt: now() + lifetimeMilliseconds })
    },

    delete(key) {
      entries.delete(key)
    },

    size() {
      return entries.size
    }
  }
}
