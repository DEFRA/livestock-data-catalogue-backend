import { setTimeout as wait } from 'node:timers/promises'

import { errorLogFields } from '#/common/helpers/logging/unexpected-error.js'

export async function acquireLock(locker, resource, logger) {
  const lock = await locker.lock(resource)
  if (!lock) {
    if (logger) {
      logger.error(`Failed to acquire lock for ${resource}`)
    }
    return null
  }
  return lock
}

export async function requireLock(locker, resource) {
  const lock = await locker.lock(resource)
  if (!lock) {
    throw new Error(`Failed to acquire lock for ${resource}`)
  }
  return lock
}

/**
 * Thrown when a lock is still held after waiting for it. Its name and code
 * say what happened in the logs, which never hold an error's message.
 */
export class LockUnavailableError extends Error {
  get name() {
    return 'LockUnavailableError'
  }

  get code() {
    return 'ERR_LOCK_UNAVAILABLE'
  }
}

/**
 * Takes a lock, trying again while someone else holds it: up to `attempts`
 * times, `intervalMilliseconds` apart. If it's still held after that, it
 * throws a `LockUnavailableError` with `failureMessage`, so the work the
 * lock guards never runs without it.
 * @param {import('mongo-locks').LockManager} locker
 * @param {string} resource
 * @param {{ attempts: number, intervalMilliseconds: number, failureMessage: string }} lockWait
 */
export async function waitForLock(
  locker,
  resource,
  { attempts, intervalMilliseconds, failureMessage }
) {
  for (let attempt = 1; attempt <= attempts; attempt++) {
    const lock = await locker.lock(resource)
    if (lock) {
      return lock
    }
    if (attempt < attempts) {
      await wait(intervalMilliseconds)
    }
  }

  throw new LockUnavailableError(failureMessage)
}

/**
 * Frees a lock. If it can't, it logs a warning with `failureMessage`
 * rather than throwing: a lock that isn't freed expires on its own within
 * 2 minutes, and failing to free it must never hide how the work it
 * guarded went. Only the error's type, code and call stack are logged.
 * @param {{ free: () => Promise<boolean> }} lock
 * @param {{ warn: Function }} logger
 * @param {string} failureMessage
 */
export async function freeLock(lock, logger, failureMessage) {
  try {
    await lock.free()
  } catch (error) {
    logger.warn({ error: errorLogFields(error) }, failureMessage)
  }
}
