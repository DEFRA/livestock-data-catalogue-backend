import { MongoBulkWriteError } from 'mongodb'

import {
  collectionNames,
  referenceCollectionNames
} from '#/database/collection-names.js'
import { referenceValues } from '#/reference-data/reference-values.js'
import { newId } from '#/repositories/ids.js'
import {
  SYSTEM_USER_ID,
  createdAttributes
} from '#/repositories/system-attributes.js'

// The sequence data asset identifiers are issued from (S05)
export const DATA_ASSET_IDENTIFIER_SEQUENCE = 'dataAssetIdentifier'

// Before the first identifier is issued, so the first is position 0, DA11111
export const BEFORE_FIRST_IDENTIFIER = -1

const DUPLICATE_KEY_ERROR_CODE = 11000

// The seed values that weren't added because another value already has the
// same name ignoring case: one a catalogue administrator added. Any other
// failure, including a write MongoDB couldn't confirm was saved safely, is a
// real fault.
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

// Adds each starting value whose code is missing. A value that's there,
// whether seeded or added by a catalogue administrator, is never changed,
// and nothing is removed.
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

/**
 * Seeds the 13 reference lists with the stories' starting values, without
 * ever overwriting or removing a value, so values a catalogue administrator
 * added survive (data model, section 7). Running it again changes nothing.
 * @param {import('mongodb').Db} db
 * @param {{ logger: { warn: Function }, now: Date }} seeding
 */
export async function seedReferenceValues(db, seeding) {
  await Promise.all(
    referenceCollectionNames.map((collectionName) =>
      seedCollection(db, collectionName, seeding)
    )
  )
}

/**
 * Adds the data asset identifier sequence if it's missing, before the first
 * identifier, so the first issued is DA11111 (S05). It's never reset.
 * @param {import('mongodb').Db} db
 */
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
