import { ReadPreference } from 'mongodb'

import { collectionNames } from '#/database/collection-names.js'
import { DATA_ASSET_IDENTIFIER_SEQUENCE } from '#/database/identifier-sequence.js'
import { LAST_IDENTIFIER_POSITION } from '#/domain/identifiers.js'
import { queryOptions } from '#/repositories/query-options.js'

const NEXT_POSITION = 1
const POSITION_ONLY = Object.freeze({ _id: 0, lastIssuedNumber: 1 })

function sequences(db) {
  return db.collection(collectionNames.identifierSequences)
}

export async function issueNextIdentifierPosition(db) {
  const sequence = await sequences(db).findOneAndUpdate(
    {
      name: DATA_ASSET_IDENTIFIER_SEQUENCE,
      lastIssuedNumber: { $lt: LAST_IDENTIFIER_POSITION }
    },
    { $inc: { lastIssuedNumber: NEXT_POSITION } },
    queryOptions({
      projection: POSITION_ONLY,
      returnDocument: 'after',
      writeConcern: { w: 'majority' }
    })
  )

  if (sequence) {
    return sequence.lastIssuedNumber
  }

  const found = await sequences(db).countDocuments(
    { name: DATA_ASSET_IDENTIFIER_SEQUENCE },
    queryOptions({ limit: 1, readPreference: ReadPreference.PRIMARY })
  )

  if (found === 0) {
    throw new Error('The data asset identifier sequence is missing')
  }

  return null
}
