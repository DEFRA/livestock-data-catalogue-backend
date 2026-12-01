import { Db, MongoClient } from 'mongodb'
import { LockManager } from 'mongo-locks'

describe('#mongoDb', () => {
  let server

  describe('Set up', () => {
    afterEach(() => {
      vi.restoreAllMocks()
    })

    beforeAll(async () => {
      // Dynamic import needed due to config being updated by vitest-mongodb
      const { createServer } = await import('#/server.js')

      server = await createServer()
      await server.initialize()
    })

    test('Server should have expected MongoDb decorators', () => {
      expect(server.db).toBeInstanceOf(Db)
      expect(server.mongoClient).toBeInstanceOf(MongoClient)
      expect(server.locker).toBeInstanceOf(LockManager)
    })

    test('MongoDb should have expected database name', () => {
      expect(server.db.databaseName).toBe('livestock-data-catalogue-backend')
    })

    test('MongoDb should have expected namespace', () => {
      expect(server.db.namespace).toBe('livestock-data-catalogue-backend')
    })

    test('Should expose the mongo-locks ready promise awaited at start-up', () => {
      expect(server.locker.ready).toBeInstanceOf(Promise)
    })

    test('runs against MongoDB 7.0.28 in a replica set, so writes can use transactions', async () => {
      const { version } = await server.db.admin().command({ buildInfo: 1 })
      const { setName } = await server.db.admin().command({ hello: 1 })
      const checks = server.db.collection('replica-set-checks')

      await server.mongoClient.withSession((session) =>
        session.withTransaction(() =>
          checks.insertOne({ check: 'transaction' }, { session })
        )
      )

      expect(version).toBe('7.0.28')
      expect(setName).toEqual(expect.any(String))
      expect(await checks.countDocuments({ check: 'transaction' })).toBe(1)
      await checks.drop()
    })

    test('sets up the catalogue’s collections and seeds its reference lists before the server is ready', async () => {
      const names = (await server.db.listCollections().toArray()).map(
        ({ name }) => name
      )

      expect(names).toEqual(
        expect.arrayContaining([
          'dataAssets',
          'organisations',
          'categories',
          'licences',
          'dataAssetChanges',
          'identifierSequences'
        ])
      )
      expect(
        await server.db
          .collection('publicationStates')
          .countDocuments({ code: 'DRAFT' })
      ).toBe(1)
      expect(
        await server.db
          .collection('identifierSequences')
          .countDocuments({ name: 'dataAssetIdentifier' })
      ).toBe(1)
    })

    test('chooses transactions for writes that belong together on a replica set', () => {
      expect(server.transactionsSupported).toBe(true)
    })

    test('answers the health check without touching the database', async () => {
      const databaseCalls = [
        vi.spyOn(server.mongoClient, 'db'),
        vi.spyOn(server.db, 'collection'),
        vi.spyOn(server.db, 'command'),
        vi.spyOn(server.db, 'admin')
      ]

      const response = await server.inject({ method: 'GET', url: '/health' })

      expect(response.statusCode).toBe(200)
      for (const call of databaseCalls) {
        expect(call).not.toHaveBeenCalled()
      }
    })

    test('Should create the lock indexes before the server is ready', async () => {
      const indexes = await server.db.collection('mongo-locks').indexes()

      expect(indexes).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ key: { action: 1 }, unique: true }),
          expect.objectContaining({
            key: { expiresAt: 1 },
            expireAfterSeconds: 0
          })
        ])
      )
    })
  })

  describe('Shut down', () => {
    afterEach(() => {
      vi.restoreAllMocks()
    })

    beforeAll(async () => {
      // Dynamic import needed due to config being updated by vitest-mongodb
      const { createServer } = await import('#/server.js')

      server = await createServer()
      await server.initialize()
    })

    test('Should close Mongo client on server stop', async () => {
      const closeSpy = vi.spyOn(server.mongoClient, 'close')
      await server.stop({ timeout: 1000 })

      expect(closeSpy).toHaveBeenCalledWith(true)
    })

    test('logs only the type of an error from closing the client, never its message', async () => {
      const { createServer } = await import('#/server.js')
      const stoppingServer = await createServer()
      await stoppingServer.initialize()
      const close = stoppingServer.mongoClient.close.bind(
        stoppingServer.mongoClient
      )
      vi.spyOn(stoppingServer.mongoClient, 'close').mockImplementationOnce(
        async () => {
          await close(true)
          throw new Error('close failed with private value')
        }
      )
      const errorLog = vi.spyOn(stoppingServer.logger, 'error')

      await stoppingServer.stop({ timeout: 0 })

      // Hapi doesn't wait for 'stop' listeners, so wait for the log
      await vi.waitFor(() =>
        expect(errorLog).toHaveBeenCalledWith(
          { error: expect.objectContaining({ type: 'Error' }) },
          'Could not close the MongoDB client'
        )
      )
      expect(JSON.stringify(errorLog.mock.calls)).not.toContain('private value')
    })
  })

  describe('When the lock indexes cannot be built', () => {
    afterEach(() => {
      vi.doUnmock('mongo-locks')
      vi.restoreAllMocks()
      vi.resetModules()
    })

    test('Should fail start-up', async () => {
      vi.resetModules()
      vi.doMock('mongo-locks', () => ({
        LockManager: class {
          ready = Promise.reject(new Error('index build failed'))
        }
      }))
      const mongodb = await import('mongodb')
      const close = vi.fn()
      vi.spyOn(mongodb.MongoClient, 'connect').mockResolvedValue({
        db: () => ({ collection: () => ({}) }),
        close
      })
      const { default: hapi } = await import('@hapi/hapi')
      const { mongoDb } = await import('#/plugins/mongodb.js')

      const failingServer = hapi.server()
      failingServer.decorate('server', 'logger', { info: vi.fn() })

      await expect(
        failingServer.register({
          plugin: mongoDb.plugin,
          options: { mongoUrl: 'mongodb://unused', databaseName: 'test' }
        })
      ).rejects.toThrow('index build failed')
      expect(close).toHaveBeenCalledWith(true)
    })
  })

  describe('When the catalogue database cannot be set up', () => {
    afterEach(() => {
      vi.restoreAllMocks()
      vi.doUnmock('#/database/set-up.js')
      vi.resetModules()
    })

    test('stops start-up and closes the connection', async () => {
      vi.resetModules()
      vi.doMock('#/database/set-up.js', () => ({
        setUpDatabase: () =>
          Promise.reject(new Error('Could not take the database set-up lock'))
      }))
      const { MongoClient: Client } = await import('mongodb')
      const closeSpy = vi.spyOn(Client.prototype, 'close')
      const { createServer } = await import('#/server.js')

      await expect(createServer()).rejects.toThrow(
        'Could not take the database set-up lock'
      )
      expect(closeSpy).toHaveBeenCalledWith(true)
    })

    test('still reports why start-up failed when closing the connection fails too', async () => {
      vi.resetModules()
      vi.doMock('#/database/set-up.js', () => ({
        setUpDatabase: () =>
          Promise.reject(new Error('Could not take the database set-up lock'))
      }))
      const { MongoClient: Client } = await import('mongodb')
      const close = Client.prototype.close
      const closeSpy = vi
        .spyOn(Client.prototype, 'close')
        .mockImplementation(async function (...options) {
          await close.apply(this, options)
          throw new Error('close failed')
        })
      const { createServer } = await import('#/server.js')

      await expect(createServer()).rejects.toThrow(
        'Could not take the database set-up lock'
      )
      expect(closeSpy).toHaveBeenCalledWith(true)
    })
  })

  describe('When MongoDB cannot run transactions', () => {
    afterEach(() => {
      vi.restoreAllMocks()
    })

    test('chooses the fallback for writes that belong together', async () => {
      const { Db } = await import('mongodb')
      const command = Db.prototype.command
      // A standalone server answers `hello` without a replica set name
      vi.spyOn(Db.prototype, 'command').mockImplementation(function (
        document,
        ...rest
      ) {
        return document.hello
          ? Promise.resolve({ isWritablePrimary: true })
          : command.call(this, document, ...rest)
      })
      const { createServer } = await import('#/server.js')

      const standaloneServer = await createServer()
      await standaloneServer.initialize()

      expect(standaloneServer.transactionsSupported).toBe(false)
      await standaloneServer.stop({ timeout: 0 })
    })
  })
})
