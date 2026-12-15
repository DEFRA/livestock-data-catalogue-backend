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

export class LockUnavailableError extends Error {
  get name() {
    return 'LockUnavailableError'
  }

  get code() {
    return 'ERR_LOCK_UNAVAILABLE'
  }
}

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

export async function freeLock(lock, logger, failureMessage) {
  try {
    await lock.free()
  } catch (error) {
    logger.warn({ error: errorLogFields(error) }, failureMessage)
  }
}
