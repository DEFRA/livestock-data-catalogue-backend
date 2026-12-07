import { LockManager } from 'mongo-locks'

import {
  collectionNames,
  coreCollectionNames
} from '#/database/collection-names.js'
import {
  BEFORE_FIRST_IDENTIFIER,
  DATA_ASSET_IDENTIFIER_SEQUENCE
} from '#/database/identifier-sequence.js'
import { identifierAt, positionOf } from '#/domain/identifiers.js'
import { prepareDatabase } from '#/plugins/mongodb.js'
import { todayInLondon } from '#/repositories/business-dates.js'
import { queryOptions } from '#/repositories/query-options.js'
import { inTransaction } from '#/repositories/transactions.js'

import { catalogueProblems } from './catalogue-rules.js'
import {
  convertSeedRecords,
  SeedDataError,
  toStoredDataAsset
} from './conversion.js'
import { readSeedRecords, recordProblems } from './seed-records.js'

// Loads the made-up catalogue into a new local catalogue, all or nothing:
// the database set up as the service sets it up, then every record, then
// the identifier sequence moved on to the highest seeded identifier, so a
// new data asset never gets one already used (data model, sections 7 and
// 8). A catalogue that already holds anything is left as it is.

/** What seeding did. */
export const seedOutcomes = Object.freeze({
  seeded: 'SEEDED',
  notNew: 'NOT_NEW',
  rulesBroken: 'RULES_BROKEN'
})

// If any of these holds a document, the catalogue isn't new: the 7 core
// collections and the change history. The reference lists are seeded by
// the service's set-up, so they don't count
const RECORD_COLLECTIONS = Object.freeze([
  ...coreCollectionNames,
  collectionNames.dataAssetChanges
])

// The order the records are written in: each after those it links to
const WRITE_ORDER = Object.freeze([
  'organisations',
  'people',
  'deliveryGroups',
  'dataServices',
  'informationAssets',
  'keywords',
  'dataAssets'
])

const MONGO_LOCKS = 'mongo-locks'
const SEQUENCE_POSITION = Object.freeze({ _id: 0, lastIssuedNumber: 1 })

function identifierSequences(db) {
  return db.collection(collectionNames.identifierSequences)
}

// New: no records, no change history, and no identifier issued, so no
// seeded identifier can be one already used, even by a deleted draft (S05).
// Read one at a time: operations in a transaction run in order
async function isNewCatalogue(db, session) {
  for (const name of RECORD_COLLECTIONS) {
    const count = await db
      .collection(name)
      .countDocuments({}, queryOptions({ limit: 1, session }))
    if (count > 0) {
      return false
    }
  }

  const sequence = await identifierSequences(db).findOne(
    { name: DATA_ASSET_IDENTIFIER_SEQUENCE },
    queryOptions({ projection: SEQUENCE_POSITION, session })
  )
  return sequence?.lastIssuedNumber === BEFORE_FIRST_IDENTIFIER
}

function highestPosition(dataAssets) {
  if (dataAssets.length === 0) {
    throw new SeedDataError('There are no data assets to seed')
  }
  return Math.max(...dataAssets.map(({ identifier }) => positionOf(identifier)))
}

async function writeCatalogue(db, documents, session) {
  if (!(await isNewCatalogue(db, session))) {
    return { outcome: seedOutcomes.notNew }
  }

  for (const name of WRITE_ORDER) {
    await db.collection(collectionNames[name]).insertMany(documents[name], {
      session
    })
  }

  const position = highestPosition(documents.dataAssets)
  await identifierSequences(db).updateOne(
    { name: DATA_ASSET_IDENTIFIER_SEQUENCE },
    { $max: { lastIssuedNumber: position } },
    { session }
  )

  return {
    outcome: seedOutcomes.seeded,
    counts: Object.fromEntries(
      WRITE_ORDER.map((name) => [name, documents[name].length])
    ),
    highestIdentifier: identifierAt(position)
  }
}

// Every rule the records break, as the API's field rules and then the
// service's domain rules see them, or the documents to write
function checkedDocuments(records, now) {
  const fieldProblems = recordProblems(records)
  if (fieldProblems.length > 0) {
    return { problems: fieldProblems }
  }

  const catalogue = convertSeedRecords(records, { now })
  const problems = catalogueProblems(catalogue, { today: todayInLondon(now) })
  if (problems.length > 0) {
    return { problems }
  }

  return {
    documents: {
      ...catalogue,
      dataAssets: catalogue.dataAssets.map(toStoredDataAsset)
    }
  }
}

/**
 * Sets the database up as the service does, then loads the made-up
 * catalogue into it, only if the catalogue is new, and only if every
 * record passes every rule. All of it is written in one transaction where
 * MongoDB runs them, as Compose's replica set does, so a failure leaves
 * nothing behind. The caller checks it's a local database first.
 * @param {object} seeding
 * @param {import('mongodb').MongoClient} seeding.client
 * @param {import('mongodb').Db} seeding.db the service's local database
 * @param {{ info: Function, warn: Function, error: Function }} seeding.logger
 * @param {Date} seeding.now when the seed runs
 * @param {Record<string, object[]>} [seeding.records] the records to load:
 *   the seed's own made-up data unless given
 * @returns {Promise<{ outcome: string, problems?: string[], counts?: Record<string, number>, highestIdentifier?: string }>}
 * @throws {import('./conversion.js').SeedDataError} if a record links to
 *   one the seed doesn't have
 */
export async function seedLocalCatalogue({ client, db, logger, now, records }) {
  const transactionsSupported = await prepareDatabase(
    db,
    new LockManager(db.collection(MONGO_LOCKS)),
    logger
  )

  const { problems, documents } = checkedDocuments(
    records ?? (await readSeedRecords()),
    now
  )
  if (problems) {
    return { outcome: seedOutcomes.rulesBroken, problems }
  }

  return inTransaction({ client, transactionsSupported }, (session) =>
    writeCatalogue(db, documents, session)
  )
}
