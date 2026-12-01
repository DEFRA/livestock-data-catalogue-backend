import { ClientSession } from 'mongodb'

import { connectToTestDatabase } from '#test/helpers/test-database.js'
import { idFromText } from '#/repositories/ids.js'
import {
  inTransaction,
  supportsTransactions,
  writeWithFollowUp
} from '#/repositories/transactions.js'

describe('#transactions', () => {
  let testDatabase
  let mainRecords
  let followUps
  let logger

  beforeAll(async () => {
    testDatabase = await connectToTestDatabase()
    mainRecords = testDatabase.db.collection('mainRecords')
    followUps = testDatabase.db.collection('followUps')
    // Created first, as the catalogue's set-up does, so the tests don't
    // depend on MongoDB creating a collection inside a transaction
    await testDatabase.db.createCollection('mainRecords')
    await testDatabase.db.createCollection('followUps')
  })

  beforeEach(() => {
    logger = { error: vi.fn() }
  })

  afterEach(async () => {
    vi.restoreAllMocks()
    await mainRecords.deleteMany({})
    await followUps.deleteMany({})
  })

  afterAll(async () => {
    await testDatabase.drop()
  })

  function writesFor(label, { followUpFails = false } = {}) {
    return {
      write: async (session) => {
        const { insertedId } = await mainRecords.insertOne(
          { label },
          { session }
        )
        return insertedId
      },
      followUp: async (session, mainId) => {
        if (followUpFails) {
          throw new Error(`follow-up refused with private value ${label}`)
        }
        await followUps.insertOne({ mainId }, { session })
      }
    }
  }

  describe('choosing the path at start-up', () => {
    test('uses transactions on a replica set', async () => {
      await expect(supportsTransactions(testDatabase.db)).resolves.toBe(true)
    })

    test('uses transactions through a sharded cluster’s router', async () => {
      const router = { command: vi.fn().mockResolvedValue({ msg: 'isdbgrid' }) }

      await expect(supportsTransactions(router)).resolves.toBe(true)
      expect(router.command).toHaveBeenCalledWith({ hello: 1 })
    })

    test('uses the fallback on a standalone server, which has no transactions', async () => {
      const standalone = {
        command: vi.fn().mockResolvedValue({ isWritablePrimary: true })
      }

      await expect(supportsTransactions(standalone)).resolves.toBe(false)
    })
  })

  describe('checking the record ID', () => {
    test.each([true, false])(
      'refuses a record ID that is text rather than a BSON UUID before writing anything (transactions: %s)',
      async (transactionsSupported) => {
        const write = vi.fn()
        const followUp = vi.fn()

        await expect(
          writeWithFollowUp(
            { client: testDatabase.client, transactionsSupported, logger },
            {
              write,
              followUp,
              recordId: 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee'
            }
          )
        ).rejects.toThrow('An internal ID must be a BSON UUID')
        expect(write).not.toHaveBeenCalled()
        expect(followUp).not.toHaveBeenCalled()
        expect(logger.error).not.toHaveBeenCalled()
      }
    )
  })

  describe('with transactions', () => {
    const database = () => ({
      client: testDatabase.client,
      transactionsSupported: true,
      logger
    })

    test('saves the main write and its follow-up together', async () => {
      const outcome = await writeWithFollowUp(database(), writesFor('together'))

      expect(outcome.followUpWritten).toBe(true)
      expect(await mainRecords.countDocuments({ _id: outcome.result })).toBe(1)
      expect(await followUps.countDocuments({ mainId: outcome.result })).toBe(1)
    })

    test('waits no longer than MONGO_QUERY_TIMEOUT_MILLISECONDS for the commit, and reads and writes with a majority', async () => {
      const withTransaction = vi.spyOn(
        ClientSession.prototype,
        'withTransaction'
      )

      await writeWithFollowUp(database(), writesFor('bounded'))

      expect(withTransaction).toHaveBeenCalledWith(expect.any(Function), {
        readConcern: { level: 'majority' },
        writeConcern: { w: 'majority' },
        readPreference: 'primary',
        maxCommitTimeMS: 5000
      })
    })

    test('saves neither when the follow-up fails, and passes the failure on', async () => {
      await expect(
        writeWithFollowUp(
          database(),
          writesFor('rolled back', { followUpFails: true })
        )
      ).rejects.toThrow('follow-up refused')

      expect(await mainRecords.countDocuments({})).toBe(0)
      expect(await followUps.countDocuments({})).toBe(0)
      expect(logger.error).not.toHaveBeenCalled()
    })
  })

  describe('without transactions (the fallback)', () => {
    const database = () => ({
      client: testDatabase.client,
      transactionsSupported: false,
      logger
    })

    test('saves the main write first, then its follow-up, with no session', async () => {
      const write = vi.fn(writesFor('in order').write)
      const followUp = vi.fn(writesFor('in order').followUp)

      const outcome = await writeWithFollowUp(database(), { write, followUp })

      expect(write).toHaveBeenCalledWith(undefined)
      expect(followUp).toHaveBeenCalledWith(undefined, outcome.result)
      expect(outcome.followUpWritten).toBe(true)
      expect(await followUps.countDocuments({ mainId: outcome.result })).toBe(1)
    })

    test('keeps the main write when the follow-up fails, logs an error without the error’s message, and says the follow-up is missing', async () => {
      const outcome = await writeWithFollowUp(
        database(),
        writesFor('kept', { followUpFails: true })
      )

      expect(outcome.followUpWritten).toBe(false)
      expect(await mainRecords.countDocuments({ _id: outcome.result })).toBe(1)
      expect(await followUps.countDocuments({})).toBe(0)
      expect(logger.error).toHaveBeenCalledTimes(1)
      expect(logger.error).toHaveBeenCalledWith(
        { error: expect.objectContaining({ type: 'Error' }) },
        'A follow-up write failed after its main write was saved without a transaction, so a change history entry may be missing'
      )
      expect(JSON.stringify(logger.error.mock.calls)).not.toContain(
        'private value'
      )
    })

    test('names the record whose follow-up is missing, with the internal IDs it is given, so the entry can be found', async () => {
      await writeWithFollowUp(database(), {
        ...writesFor('named', { followUpFails: true }),
        recordId: idFromText('aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee')
      })

      expect(logger.error).toHaveBeenCalledWith(
        {
          record: { id: 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee' },
          error: expect.objectContaining({ type: 'Error' })
        },
        expect.any(String)
      )
    })

    test('passes on a failed main write, and never makes the follow-up', async () => {
      const followUp = vi.fn()

      await expect(
        writeWithFollowUp(database(), {
          write: () => Promise.reject(new Error('main write refused')),
          followUp
        })
      ).rejects.toThrow('main write refused')
      expect(followUp).not.toHaveBeenCalled()
    })
  })

  describe('reads and writes that must see one consistent database', () => {
    test('run in one transaction, with majority reads and writes, and give its result', async () => {
      const withTransaction = vi.spyOn(
        ClientSession.prototype,
        'withTransaction'
      )

      const result = await inTransaction(
        { client: testDatabase.client, transactionsSupported: true },
        async (session) => {
          expect(session).toBeInstanceOf(ClientSession)
          await mainRecords.insertOne({ label: 'consistent' }, { session })
          return 'saved'
        }
      )

      expect(result).toBe('saved')
      expect(await mainRecords.countDocuments({ label: 'consistent' })).toBe(1)
      expect(withTransaction).toHaveBeenCalledWith(expect.any(Function), {
        readConcern: { level: 'majority' },
        writeConcern: { w: 'majority' },
        readPreference: 'primary',
        maxCommitTimeMS: 5000
      })
    })

    test('save nothing when the work fails in a transaction, and pass the failure on', async () => {
      await expect(
        inTransaction(
          { client: testDatabase.client, transactionsSupported: true },
          async (session) => {
            await mainRecords.insertOne({ label: 'rolled back' }, { session })
            throw new Error('check refused')
          }
        )
      ).rejects.toThrow('check refused')

      expect(await mainRecords.countDocuments({})).toBe(0)
    })

    test('run once with no session without transactions', async () => {
      const work = vi.fn().mockResolvedValue('saved')

      await expect(
        inTransaction(
          { client: testDatabase.client, transactionsSupported: false },
          work
        )
      ).resolves.toBe('saved')
      expect(work).toHaveBeenCalledTimes(1)
      expect(work).toHaveBeenCalledWith(undefined)
    })
  })
})
