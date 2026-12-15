import { MongoBulkWriteError } from 'mongodb'

import { DUPLICATE_KEY_ERROR_CODE } from '#/common/constants/database.js'
import {
  collectionNames,
  referenceCollectionNames
} from '#/database/collection-names.js'
import {
  BEFORE_FIRST_IDENTIFIER,
  DATA_ASSET_IDENTIFIER_SEQUENCE
} from '#/database/identifier-sequence.js'
import { referenceValues } from '#/reference-data/reference-values.js'
import { newId } from '#/repositories/ids.js'
import {
  SYSTEM_USER_ID,
  createdAttributes
} from '#/repositories/system-attributes.js'

function codesKeptOut(error, values) {
  if (
    !(error instanceof MongoBulkWriteError) ||
    error.result.getWriteConcernError()
  ) {
    return null
  }

  const writeErrors = [error.writeErrors].flat()
  const onlyDuplicates = writeErrors.every(
    ({ code }) => code === DUPLICATE_KEY_ERROR_CODE
  )

  return onlyDuplicates
    ? writeErrors.map(({ index }) => values[index].code)
    : null
}

async function seedCollection(db, collectionName, { logger, now }) {
  const values = referenceValues[collectionName]
  const operations = values.map(({ code, ...value }) => ({
    updateOne: {
      filter: { code },
      update: {
        $setOnInsert: {
          _id: newId(),
          ...value,
          ...createdAttributes({ userId: SYSTEM_USER_ID, now })
        }
      },
      upsert: true
    }
  }))

  try {
    await db
      .collection(collectionName)
      .bulkWrite(operations, { ordered: false })
  } catch (error) {
    const codes = codesKeptOut(error, values)
    if (codes === null) {
      throw error
    }
    logger.warn(
      `Starting values not added to ${collectionName}, because another value already has the same name: ${codes.join(', ')}`
    )
  }
}

export async function seedReferenceValues(db, seeding) {
  await Promise.all(
    referenceCollectionNames.map((collectionName) =>
      seedCollection(db, collectionName, seeding)
    )
  )
}

export async function ensureIdentifierSequence(db) {
  await db.collection(collectionNames.identifierSequences).updateOne(
    { name: DATA_ASSET_IDENTIFIER_SEQUENCE },
    {
      $setOnInsert: {
        _id: newId(),
        lastIssuedNumber: BEFORE_FIRST_IDENTIFIER
      }
    },
    { upsert: true }
  )
}
