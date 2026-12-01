import { randomUUID } from 'node:crypto'

import { MongoClient } from 'mongodb'

/**
 * A database of its own on the test replica set, which every test file in a
 * run shares, so one file's data never meets another's. Call `drop` when the
 * file's tests finish, to remove the database and close the connection.
 * @returns {Promise<{ client: MongoClient, db: import('mongodb').Db, drop: () => Promise<void> }>}
 */
export async function connectToTestDatabase() {
  const client = await MongoClient.connect(process.env.MONGO_URI)
  const db = client.db(`test-${randomUUID()}`)

  return {
    client,
    db,
    drop: async () => {
      await db.dropDatabase()
      await client.close()
    }
  }
}
