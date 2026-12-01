import { setup as startMongoDb, teardown as stopMongoDb } from 'vitest-mongodb'

// The same MongoDB version as compose.yml, as a single-node replica set, so
// tests can use transactions, as the service can on CDP
const MONGODB_VERSION = '7.0.28'

// A Vitest global set-up: one replica set for the whole run, rather than one
// for each test file, which was slow and could race for a port. Test files
// run one at a time (`fileParallelism: false`).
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
