import { MongoClient } from 'mongodb'
import { LockManager } from 'mongo-locks'

import { setUpDatabase } from '#/database/set-up.js'
import { supportsTransactions } from '#/repositories/transactions.js'

export const mongoDb = {
  plugin: {
    name: 'mongodb',
    version: '1.0.0',
    register: async function (server, options) {
      server.logger.info('Setting up MongoDb')

      const client = await MongoClient.connect(options.mongoUrl, {
        ...options.mongoOptions
      })

      const databaseName = options.databaseName
      const db = client.db(databaseName)
      const locker = new LockManager(db.collection('mongo-locks'))

      let transactionsSupported
      try {
        transactionsSupported = await prepareDatabase(db, locker, server.logger)
      } catch (error) {
        // Start-up fails, so don't leave the connection open
        await client.close(true)
        throw error
      }

      server.logger.info(`MongoDb connected to ${databaseName}`)

      server.decorate('server', 'mongoClient', client)
      server.decorate('server', 'db', db)
      server.decorate('server', 'locker', locker)
      // Whether writes that belong together use a transaction, or the
      // fallback (data model, section 6): see `writeWithFollowUp`
      server.decorate('server', 'transactionsSupported', transactionsSupported)
      server.decorate('request', 'db', () => db, { apply: true })
      server.decorate('request', 'locker', () => locker, { apply: true })

      server.events.on('stop', async () => {
        server.logger.info('Closing Mongo client')
        try {
          await client.close(true)
        } catch (e) {
          server.logger.error(e, 'failed to close mongo client')
        }
      })
    }
  }
}

// Everything the database needs before the server takes requests. Returns
// whether writes that belong together can use a transaction
async function prepareDatabase(db, locker, logger) {
  // LockManager starts building its indexes in its constructor. Wait for
  // them, so they exist before requests and a quick stop can't cut them
  // off (mongo-locks 3.2.0 marks `ready` private but has no other way)
  await locker.ready
  await createIndexes(db)

  // The catalogue's collections, validators, indexes and reference lists,
  // before the server starts listening. `/health` itself never touches the
  // database, so it stays fast whatever the database is doing
  await setUpDatabase({ db, locker, logger })

  const transactionsSupported = await supportsTransactions(db)
  logTransactionPath(logger, transactionsSupported)
  return transactionsSupported
}

async function createIndexes(db) {
  await db.collection('mongo-locks').createIndex({ id: 1 })
}

function logTransactionPath(logger, transactionsSupported) {
  if (transactionsSupported) {
    logger.info(
      'MongoDB runs transactions, so writes that belong together are saved together'
    )
    return
  }

  logger.warn(
    "MongoDB can't run transactions here, so writes that belong together are saved one after the other"
  )
}
