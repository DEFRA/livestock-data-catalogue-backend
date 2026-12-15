export function createFixedWindowCounter({ windowMilliseconds, maxKeys, now }) {
  const counts = new Map()
  let currentWindow

  return {
    hit(key, limit) {
      const time = now()
      const window = Math.floor(time / windowMilliseconds)

      if (window !== currentWindow) {
        counts.clear()
        currentWindow = window
      }

      if (!counts.has(key) && counts.size >= maxKeys) {
        counts.delete(counts.keys().next().value)
      }

      const count = (counts.get(key) ?? 0) + 1
      counts.set(key, count)

      const windowEnd = (window + 1) * windowMilliseconds
      return {
        allowed: count <= limit,
        retryAfterSeconds: Math.max(1, Math.ceil((windowEnd - time) / 1000))
      }
    },

    get size() {
      return counts.size
    }
  }
}
