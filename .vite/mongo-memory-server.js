import { setup as startMongoDb, teardown as stopMongoDb } from 'vitest-mongodb'

const MONGODB_VERSION = '7.0.28'

export async function setup() {
  await startMongoDb({
    type: 'replSet',
    serverOptions: {
      binary: { version: MONGODB_VERSION },
      replSet: { count: 1, storageEngine: 'wiredTiger' }
    }
  })
  process.env.MONGO_URI = globalThis.__MONGO_URI__
}

export async function teardown() {
  await stopMongoDb()
}
