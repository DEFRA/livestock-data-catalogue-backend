import {
  LockUnavailableError,
  acquireLock,
  freeLock,
  requireLock,
  waitForLock
} from './mongo-lock.js'

describe('Lock Functions', () => {
  let locker
  let logger

  beforeEach(() => {
    locker = {
      lock: vi.fn()
    }
    logger = {
      error: vi.fn(),
      warn: vi.fn()
    }
  })

  describe('acquireLock', () => {
    test('should acquire lock and return it', async () => {
      const resource = 'testResource'
      const mockLock = { id: 'lockId' }

      locker.lock.mockResolvedValue(mockLock) // Mocking lock method to resolve a lock

      const result = await acquireLock(locker, resource, logger)

      expect(result).toEqual(mockLock)
      expect(logger.error).not.toHaveBeenCalled()
      expect(locker.lock).toHaveBeenCalledWith(resource)
    })

    test('should log error and return null if lock cannot be acquired', async () => {
      const resource = 'testResource'

      locker.lock.mockResolvedValue(null) // Mocking lock method to resolve to null

      const result = await acquireLock(locker, resource, logger)

      expect(result).toBeNull()
      expect(logger.error).toHaveBeenCalledWith(
        `Failed to acquire lock for ${resource}`
      )
      expect(locker.lock).toHaveBeenCalledWith(resource)
    })
  })

  describe('requireLock', () => {
    test('should acquire lock and return it', async () => {
      const resource = 'testResource'
      const mockLock = { id: 'lockId' }

      locker.lock.mockResolvedValue(mockLock) // Mocking lock method to resolve a lock

      const result = await requireLock(locker, resource)

      expect(result).toEqual(mockLock)
      expect(locker.lock).toHaveBeenCalledWith(resource)
    })

    test('should throw error if lock cannot be acquired', async () => {
      const resource = 'testResource'

      locker.lock.mockResolvedValue(null) // Mocking lock method to resolve to null

      await expect(requireLock(locker, resource)).rejects.toThrow(
        `Failed to acquire lock for ${resource}`
      )
      expect(locker.lock).toHaveBeenCalledWith(resource)
    })
  })

  describe('waitForLock', () => {
    const lockWait = {
      attempts: 3,
      intervalMilliseconds: 1,
      failureMessage: 'Could not take the example lock'
    }

    test('takes a free lock at once', async () => {
      const lock = { id: 'lockId' }
      locker.lock.mockResolvedValue(lock)

      await expect(waitForLock(locker, 'example', lockWait)).resolves.toBe(lock)
      expect(locker.lock).toHaveBeenCalledTimes(1)
      expect(locker.lock).toHaveBeenCalledWith('example')
    })

    test('tries again while someone else holds the lock, and takes it when it is freed', async () => {
      const lock = { id: 'lockId' }
      locker.lock
        .mockResolvedValueOnce(null)
        .mockResolvedValueOnce(null)
        .mockResolvedValueOnce(lock)

      await expect(waitForLock(locker, 'example', lockWait)).resolves.toBe(lock)
      expect(locker.lock).toHaveBeenCalledTimes(3)
    })

    test('gives up with its failure message once every attempt finds the lock held', async () => {
      locker.lock.mockResolvedValue(null)

      const failure = waitForLock(locker, 'example', lockWait)

      await expect(failure).rejects.toThrow('Could not take the example lock')
      await expect(failure).rejects.toBeInstanceOf(LockUnavailableError)
      await expect(failure).rejects.toMatchObject({
        name: 'LockUnavailableError',
        code: 'ERR_LOCK_UNAVAILABLE'
      })
      expect(locker.lock).toHaveBeenCalledTimes(3)
    })
  })

  describe('freeLock', () => {
    test('frees the lock', async () => {
      const lock = { free: vi.fn().mockResolvedValue(true) }

      await freeLock(lock, logger, 'Could not free the example lock')

      expect(lock.free).toHaveBeenCalledTimes(1)
      expect(logger.warn).not.toHaveBeenCalled()
    })

    test('warns rather than throws when the lock cannot be freed, never logging the error’s message', async () => {
      const lock = {
        free: vi.fn().mockRejectedValue(new Error('private detail'))
      }

      await expect(
        freeLock(lock, logger, 'Could not free the example lock')
      ).resolves.toBeUndefined()

      expect(logger.warn).toHaveBeenCalledWith(
        { error: expect.objectContaining({ type: 'Error' }) },
        'Could not free the example lock'
      )
      expect(JSON.stringify(logger.warn.mock.calls)).not.toContain(
        'private detail'
      )
    })
  })
})
