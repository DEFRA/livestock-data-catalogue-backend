/**
 * The error when a call takes longer than it's allowed to.
 */
export class TimeoutError extends Error {
  constructor() {
    super('The call took too long')
    this.name = 'TimeoutError'
    this.code = 'ETIMEDOUT'
  }
}

/**
 * Waits for a promise for at most this long, then throws a `TimeoutError`.
 * The work itself isn't stopped: use it for calls that can't take an
 * `AbortSignal`, and give the call its own timeout as well where it can.
 * @template T
 * @param {Promise<T>} promise
 * @param {number} timeoutMilliseconds
 * @returns {Promise<T>}
 */
export async function withTimeout(promise, timeoutMilliseconds) {
  let timer

  const timeout = new Promise((_resolve, reject) => {
    timer = setTimeout(() => reject(new TimeoutError()), timeoutMilliseconds)
  })

  try {
    return await Promise.race([promise, timeout])
  } finally {
    clearTimeout(timer)
  }
}

function rejectWhenAborted(signal) {
  return new Promise((_resolve, reject) => {
    signal.addEventListener('abort', () => reject(signal.reason), {
      once: true
    })
  })
}

/**
 * Node's built-in `fetch` (through the CDP proxy with `NODE_USE_ENV_PROXY`),
 * stopped by a signal, such as `AbortSignal.timeout(…)`. The request is
 * aborted when the signal fires, and the call fails then even if the request
 * doesn't stop at once. Keep the signal, to tell a timeout from another
 * failure (`signal.aborted`); reading the body stops when it fires too.
 * @param {string} address
 * @param {RequestInit} init
 * @param {AbortSignal} signal
 * @returns {Promise<Response>} rejects with the fetch's error, or the
 *   signal's reason
 */
export function fetchUntilAborted(address, init, signal) {
  return Promise.race([
    fetch(address, { ...init, signal }),
    rejectWhenAborted(signal)
  ])
}

/**
 * A response's body as JSON, stopped by the same signal as its request, so
 * a body that never finishes can't hold the caller for longer than its
 * timeout.
 * @param {Response} response
 * @param {AbortSignal} signal
 * @returns {Promise<unknown>}
 */
export function readJsonUntilAborted(response, signal) {
  return Promise.race([response.json(), rejectWhenAborted(signal)])
}
