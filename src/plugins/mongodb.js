import { MongoClient } from 'mongodb'
import { LockManager } from 'mongo-locks'

import { errorLogFields } from '#/common/helpers/logging/unexpected-error.js'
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
        await closeClient(client, server.logger)
        throw error
      }

      server.logger.info(`MongoDb connected to ${databaseName}`)

      server.decorate('server', 'mongoClient', client)
      server.decorate('server', 'db', db)
      server.decorate('server', 'locker', locker)
      server.decorate('server', 'transactionsSupported', transactionsSupported)
      server.decorate('request', 'db', () => db, { apply: true })
      server.decorate('request', 'locker', () => locker, { apply: true })

      server.events.on('stop', async () => {
        server.logger.info('Closing Mongo client')
        await closeClient(client, server.logger)
      })
    }
  }
}

async function closeClient(client, logger) {
  try {
    await client.close(true)
  } catch (error) {
    logger.error(
      { error: errorLogFields(error) },
      'Could not close the MongoDB client'
    )
  }
}

async function prepareDatabase(db, locker, logger) {
  await locker.ready
  await createIndexes(db)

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
