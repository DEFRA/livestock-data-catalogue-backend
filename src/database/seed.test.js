import { LockManager } from 'mongo-locks'
import { MongoServerError, UUID } from 'mongodb'

import { connectToTestDatabase } from '#test/helpers/test-database.js'
import { referenceCollectionNames } from '#/database/collection-names.js'
import { DATA_ASSET_IDENTIFIER_SEQUENCE } from '#/database/identifier-sequence.js'
import { setUpDatabase } from '#/database/set-up.js'
import { referenceValues } from '#/reference-data/reference-values.js'
import { newId } from '#/repositories/ids.js'

const FIRST_START = new Date('2026-12-01T08:00:00.000Z')
const LATER_START = new Date('2026-12-02T08:00:00.000Z')
const ADMINISTRATOR_ID = 'eeeeeeee-5555-4555-8555-555555555555'

function silentLogger() {
  return { info: vi.fn(), warn: vi.fn() }
}

// Each reference collection's values, and the identifier sequence, without
// changing their order
async function seededState(db) {
  const collections = [...referenceCollectionNames, 'identifierSequences']
  const entries = await Promise.all(
    collections.map(async (name) => [
      name,
      await db.collection(name).find().sort({ code: 1, name: 1 }).toArray()
    ])
  )
  return Object.fromEntries(entries)
}

describe('#seeding the reference lists and the identifier sequence', () => {
  let testDatabase
  let locker

  beforeAll(async () => {
    testDatabase = await connectToTestDatabase()
    locker = new LockManager(testDatabase.db.collection('mongo-locks'))
  })

  // Each test starts with the collections set up and nothing seeded
  beforeEach(async () => {
    await Promise.all(
      [...referenceCollectionNames, 'identifierSequences'].map((name) =>
        testDatabase.db.collection(name).deleteMany({})
      )
    )
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  afterAll(async () => {
    await testDatabase.drop()
  })

  function setUp({ logger = silentLogger(), now = FIRST_START } = {}) {
    return setUpDatabase({
      db: testDatabase.db,
      locker,
      logger,
      now: () => now,
      oneOffChanges: []
    })
  }

  function values(collectionName) {
    return testDatabase.db
      .collection(collectionName)
      .find({}, { projection: { _id: 0 } })
      .toArray()
  }

  test.each(referenceCollectionNames)(
    'seeds every starting value of %s, created by the system',
    async (collectionName) => {
      await setUp()

      expect(await values(collectionName)).toEqual(
        expect.arrayContaining(
          referenceValues[collectionName].map((value) => ({
            ...value,
            systemCreatedDateTime: FIRST_START,
            systemCreatedByUserId: 'system'
          }))
        )
      )
      expect(await values(collectionName)).toHaveLength(
        referenceValues[collectionName].length
      )
    }
  )

  test('gives each seeded value a new internal ID', async () => {
    await setUp()

    const domains = await testDatabase.db.collection('domains').find().toArray()

    expect(domains.every(({ _id }) => _id instanceof UUID)).toBe(true)
    expect(new Set(domains.map(({ _id }) => _id.toHexString())).size).toBe(
      domains.length
    )
  })

  test('stores AVRO and HARD_COPY with no media type', async () => {
    await setUp()

    const formats = testDatabase.db.collection('distributionFormats')

    expect(
      await formats.countDocuments({
        code: { $in: ['AVRO', 'HARD_COPY'] },
        mediaType: { $exists: false }
      })
    ).toBe(2)
    expect(
      await formats.countDocuments({ mediaType: { $in: ['TBC', 'None'] } })
    ).toBe(0)
  })

  test('adds the identifier sequence before the first identifier, so the first issued is DA11111', async () => {
    await setUp()

    const sequences = await testDatabase.db
      .collection('identifierSequences')
      .find({ lastIssuedNumber: { $type: 'int' } })
      .toArray()

    expect(sequences).toEqual([
      {
        _id: expect.any(UUID),
        name: DATA_ASSET_IDENTIFIER_SEQUENCE,
        lastIssuedNumber: -1
      }
    ])
  })

  test('changes nothing when it runs a second time: no duplicates, and the same IDs and creation times', async () => {
    await setUp()
    const before = await seededState(testDatabase.db)

    await setUp({ now: LATER_START })

    expect(await seededState(testDatabase.db)).toEqual(before)
  })

  test('never resets the identifier sequence once identifiers have been issued', async () => {
    await setUp()
    await testDatabase.db
      .collection('identifierSequences')
      .updateOne(
        { name: DATA_ASSET_IDENTIFIER_SEQUENCE },
        { $inc: { lastIssuedNumber: 5 } }
      )

    await setUp({ now: LATER_START })

    const sequence = await testDatabase.db
      .collection('identifierSequences')
      .findOne({ name: DATA_ASSET_IDENTIFIER_SEQUENCE })
    expect(sequence.lastIssuedNumber).toBe(4)
  })

  test('keeps a value a catalogue administrator added, and never removes it', async () => {
    await setUp()
    const addedValue = {
      _id: newId(),
      code: 'GOATS',
      name: 'Goats',
      vocabularyReference: 'https://vocabulary.example.gov.uk/categories/goats',
      systemCreatedDateTime: FIRST_START,
      systemCreatedByUserId: ADMINISTRATOR_ID
    }
    await testDatabase.db.collection('categories').insertOne(addedValue)

    await setUp({ now: LATER_START })

    expect(
      await testDatabase.db.collection('categories').findOne({ code: 'GOATS' })
    ).toEqual(addedValue)
    expect(
      await testDatabase.db.collection('categories').countDocuments()
    ).toBe(referenceValues.categories.length + 1)
  })

  test('never overwrites a value that already has a starting value’s code', async () => {
    await testDatabase.db.collection('categories').insertOne({
      _id: newId(),
      code: 'BOVINE',
      name: 'Cattle and bison',
      systemCreatedDateTime: FIRST_START,
      systemCreatedByUserId: ADMINISTRATOR_ID
    })

    await setUp({ now: LATER_START })

    expect(
      await testDatabase.db
        .collection('categories')
        .find({ code: 'BOVINE' }, { projection: { _id: 0 } })
        .toArray()
    ).toEqual([
      {
        code: 'BOVINE',
        name: 'Cattle and bison',
        systemCreatedDateTime: FIRST_START,
        systemCreatedByUserId: ADMINISTRATOR_ID
      }
    ])
  })

  test('leaves out a starting value whose name an administrator already used ignoring case, adds the rest, and logs one warning naming it', async () => {
    await testDatabase.db.collection('domains').insertOne({
      _id: newId(),
      code: 'LIVESTOCK_ADDRESS',
      name: 'ADDRESS',
      systemCreatedDateTime: FIRST_START,
      systemCreatedByUserId: ADMINISTRATOR_ID
    })
    const logger = silentLogger()

    await setUp({ logger })

    const domains = testDatabase.db.collection('domains')
    expect(await domains.countDocuments({ code: 'ADDRESS' })).toBe(0)
    expect(await domains.countDocuments()).toBe(referenceValues.domains.length)
    expect(logger.warn).toHaveBeenCalledTimes(1)
    expect(logger.warn).toHaveBeenCalledWith(
      'Starting values not added to domains, because another value already has the same name: ADDRESS'
    )
  })

  test('stops start-up when a starting value is refused for any reason other than its name, such as a validator kept after collMod was refused', async () => {
    await setUp()
    await testDatabase.db.collection('domains').deleteMany({})
    await testDatabase.db.command({
      collMod: 'domains',
      validator: { $jsonSchema: { required: ['notInTheDataModel'] } }
    })
    const command = testDatabase.db.command.bind(testDatabase.db)
    vi.spyOn(testDatabase.db, 'command').mockImplementation((document) =>
      document.collMod
        ? Promise.reject(
            new MongoServerError({ message: 'not authorised', code: 13 })
          )
        : command(document)
    )

    await expect(setUp({ now: LATER_START })).rejects.toMatchObject({
      name: 'MongoBulkWriteError',
      code: 121
    })
  })

  test('stops start-up when MongoDB cannot confirm the starting values were saved safely', async () => {
    await setUp()
    await testDatabase.db.collection('licences').deleteMany({})
    const collection = testDatabase.db.collection.bind(testDatabase.db)
    vi.spyOn(testDatabase.db, 'collection').mockImplementation((name) => {
      const found = collection(name)
      if (name === 'licences') {
        const bulkWrite = found.bulkWrite.bind(found)
        // The test replica set has 1 member, so 3 can never confirm a write
        vi.spyOn(found, 'bulkWrite').mockImplementation((operations, options) =>
          bulkWrite(operations, { ...options, writeConcern: { w: 3 } })
        )
      }
      return found
    })

    await expect(setUp({ now: LATER_START })).rejects.toMatchObject({
      name: 'MongoBulkWriteError'
    })
  })

  test('stops start-up when seeding fails for any other reason', async () => {
    await setUp()
    const collection = testDatabase.db.collection.bind(testDatabase.db)
    vi.spyOn(testDatabase.db, 'collection').mockImplementation((name) => {
      const found = collection(name)
      if (name === 'licences') {
        vi.spyOn(found, 'bulkWrite').mockRejectedValue(
          new MongoServerError({ message: 'not primary', code: 10107 })
        )
      }
      return found
    })

    await expect(setUp({ now: LATER_START })).rejects.toThrow('not primary')
  })
})
