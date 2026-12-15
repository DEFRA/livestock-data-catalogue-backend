import { randomUUID } from 'node:crypto'

import { MongoClient } from 'mongodb'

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
