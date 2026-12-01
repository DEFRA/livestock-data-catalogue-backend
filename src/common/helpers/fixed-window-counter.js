/**
 * Counts hits for each key in fixed windows of time, such as each minute, in
 * this instance's memory. Every key shares the same windows, so when a new
 * window starts every count is cleared at once, and memory holds only the
 * keys seen in the current window. It never holds more than `maxKeys`: when
 * full, the oldest key is dropped, which can only reset that key's count.
 * @param {{ windowMilliseconds: number, maxKeys: number, now: () => number }} options
 */
export function createFixedWindowCounter({ windowMilliseconds, maxKeys, now }) {
  const counts = new Map()
  let currentWindow

  return {
    /**
     * Counts one hit for the key, and says whether it's within the limit.
     * @param {string} key
     * @param {number} limit
     * @returns {{ allowed: boolean, retryAfterSeconds: number }}
     */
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
