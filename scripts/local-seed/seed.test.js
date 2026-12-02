import { LockManager } from 'mongo-locks'

import { catalogueCollections } from '#/database/catalogue-collections.js'
import { collectionNames } from '#/database/collection-names.js'
import { DATA_ASSET_IDENTIFIER_SEQUENCE } from '#/database/identifier-sequence.js'
import { setUpDatabase } from '#/database/set-up.js'
import { positionOf } from '#/domain/identifiers.js'
import { publicationChecks } from '#/domain/publication-checks.js'
import { todayInLondon } from '#/repositories/business-dates.js'
import { toDataAsset } from '#/repositories/data-asset-documents.js'
import { connectToTestDatabase } from '#test/helpers/test-database.js'

import { readSeedRecords } from './seed-records.js'
import { seedLocalCatalogue, seedOutcomes } from './seed.js'

const NOW = new Date('2026-12-02T08:00:00.000Z')
const SEEDED_COUNTS = Object.freeze({
  organisations: 8,
  people: 7,
  deliveryGroups: 2,
  dataServices: 2,
  informationAssets: 2,
  keywords: 19,
  dataAssets: 14
})
const RECORD_COLLECTIONS = Object.keys(SEEDED_COUNTS)
const DUPLICATE_KEY = 11000

describe('#seeding a local catalogue', () => {
  let testDatabase
  let db
  let logger

  beforeEach(async () => {
    testDatabase = await connectToTestDatabase()
    db = testDatabase.db
    logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn() }
  })

  afterEach(async () => {
    await testDatabase.drop()
  })

  // The database as the service sets it up, with nothing seeded
  async function setUp() {
    await setUpDatabase({
      db,
      locker: new LockManager(db.collection('mongo-locks')),
      logger
    })
  }

  function seed(options = {}) {
    return seedLocalCatalogue({
      client: testDatabase.client,
      db,
      logger,
      now: NOW,
      ...options
    })
  }

  async function everyDocument() {
    return Object.fromEntries(
      await Promise.all(
        catalogueCollections.map(async ({ name }) => [
          name,
          await db.collection(name).find({}).sort({ _id: 1 }).toArray()
        ])
      )
    )
  }

  async function recordCounts() {
    return Object.fromEntries(
      await Promise.all(
        RECORD_COLLECTIONS.map(async (name) => [
          name,
          await db.collection(collectionNames[name]).countDocuments()
        ])
      )
    )
  }

  async function lastIssuedNumber() {
    const sequence = await db
      .collection(collectionNames.identifierSequences)
      .findOne({ name: DATA_ASSET_IDENTIFIER_SEQUENCE })
    return sequence.lastIssuedNumber
  }

  test('The made-up catalogue is loaded into a new catalogue', async () => {
    expect(await seed()).toEqual({
      outcome: seedOutcomes.seeded,
      counts: SEEDED_COUNTS,
      highestIdentifier: 'DA1111F'
    })
    expect(await recordCounts()).toEqual(SEEDED_COUNTS)
  })

  test('The database is set up as the service sets it up, first', async () => {
    await seed()

    const collections = await db.listCollections().toArray()
    for (const { name, validator } of catalogueCollections) {
      expect(
        collections.find((collection) => collection.name === name).options
          .validator
      ).toEqual(validator)
    }
    expect(
      await db.collection(collectionNames.licences).countDocuments()
    ).toBeGreaterThan(0)
    expect(logger.info).toHaveBeenCalledWith('Database set up')
  })

  test("Every seeded document passes its collection's validator", async () => {
    await seed()

    for (const { name, validator } of catalogueCollections) {
      const collection = db.collection(name)
      expect(await collection.countDocuments(validator)).toBe(
        await collection.countDocuments()
      )
    }
  })

  test('The identifier sequence moves on to DA1111F, the highest seeded identifier', async () => {
    await seed()

    expect(await lastIssuedNumber()).toBe(positionOf('DA1111F'))
  })

  test('Every seeded Published and Deprecated data asset passes the S26 publication checks', async () => {
    await seed()

    const visible = await db
      .collection(collectionNames.dataAssets)
      .find({ publicationStateCode: { $in: ['PUBLISHED', 'DEPRECATED'] } })
      .toArray()

    expect(visible).toHaveLength(12)
    for (const document of visible) {
      expect(
        publicationChecks(toDataAsset(document), {
          today: todayInLondon(new Date())
        })
      ).toEqual([])
    }
  })

  test('No change history is seeded, as the data model lists none', async () => {
    await seed()

    expect(
      await db.collection(collectionNames.dataAssetChanges).countDocuments()
    ).toBe(0)
  })

  describe('Running it again', () => {
    test('Seeding a second time changes nothing, and says the catalogue is not new', async () => {
      await seed()
      const before = await everyDocument()

      expect(await seed()).toEqual({ outcome: seedOutcomes.notNew })
      expect(await everyDocument()).toEqual(before)
    })

    test.each([
      [
        'a data asset',
        collectionNames.dataAssets,
        { identifier: 'DA11111', titleName: 'Example' }
      ],
      ['an organisation', collectionNames.organisations, { name: 'Example' }],
      ['a keyword', collectionNames.keywords, { name: 'Example' }],
      [
        'a change history entry',
        collectionNames.dataAssetChanges,
        { changeTypeCode: 'CREATED' }
      ]
    ])(
      'A catalogue that already holds %s is left as it is',
      async (_name, collectionName, document) => {
        await setUp()
        await db
          .collection(collectionName)
          .insertOne(document, { bypassDocumentValidation: true })

        expect(await seed()).toEqual({ outcome: seedOutcomes.notNew })
        expect(await db.collection(collectionName).countDocuments()).toBe(1)
        expect(await lastIssuedNumber()).toBe(-1)
      }
    )

    test('A catalogue that has issued an identifier is left as it is, so none is used again', async () => {
      await setUp()
      await db
        .collection(collectionNames.identifierSequences)
        .updateOne(
          { name: DATA_ASSET_IDENTIFIER_SEQUENCE },
          { $set: { lastIssuedNumber: 0 } }
        )

      expect(await seed()).toEqual({ outcome: seedOutcomes.notNew })
      expect(await recordCounts()).toEqual(
        Object.fromEntries(RECORD_COLLECTIONS.map((name) => [name, 0]))
      )
    })
  })

  describe('Nothing is written when the seed data is wrong', () => {
    let records

    beforeEach(async () => {
      records = await readSeedRecords()
    })

    test('Records that break the field rules', async () => {
      records.organisations[0].name = ' Example Department'

      expect(await seed({ records })).toEqual({
        outcome: seedOutcomes.rulesBroken,
        problems: [expect.stringMatching(/^organisations: .*name.* whitespace/)]
      })
      expect(await recordCounts()).toEqual(
        Object.fromEntries(RECORD_COLLECTIONS.map((name) => [name, 0]))
      )
    })

    test('Data that breaks a domain rule', async () => {
      delete records.dataAssets[0].distributions

      expect(await seed({ records })).toEqual({
        outcome: seedOutcomes.rulesBroken,
        problems: [
          'The data asset DA11111: At least one Distribution is required'
        ]
      })
      expect(await lastIssuedNumber()).toBe(-1)
    })

    test('A write the database refuses leaves nothing behind', async () => {
      records.keywords.push({ name: 'CATTLE', languageCode: 'en' })

      await expect(seed({ records })).rejects.toMatchObject({
        code: DUPLICATE_KEY
      })
      expect(await recordCounts()).toEqual(
        Object.fromEntries(RECORD_COLLECTIONS.map((name) => [name, 0]))
      )
      expect(await lastIssuedNumber()).toBe(-1)
    })
  })
})
