export class TimeoutError extends Error {
  constructor() {
    super('The call took too long')
    this.name = 'TimeoutError'
    this.code = 'ETIMEDOUT'
  }
}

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

export function fetchUntilAborted(address, init, signal) {
  return Promise.race([
    fetch(address, { ...init, signal }),
    rejectWhenAborted(signal)
  ])
}

export function readJsonUntilAborted(response, signal) {
  return Promise.race([response.json(), rejectWhenAborted(signal)])
}
