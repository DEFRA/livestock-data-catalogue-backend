import { LockManager } from 'mongo-locks'
import { Collection } from 'mongodb'

import { collectionNames } from '#/database/collection-names.js'
import {
  REPLACED_CATEGORY_CODES,
  removeReplacedCategories
} from '#/database/changes/remove-replaced-categories.js'
import { setUpDatabase } from '#/database/set-up.js'
import { newId } from '#/repositories/ids.js'
import { validDocument } from '#test/helpers/catalogue-documents.js'
import { connectToTestDatabase } from '#test/helpers/test-database.js'

const NOW = new Date('2026-12-10T09:00:00.000Z')
const ADMINISTRATOR_ID = 'eeeeeeee-5555-4555-8555-555555555555'

function logger() {
  return { info: vi.fn(), warn: vi.fn(), error: vi.fn() }
}

describe('#the one-off change 2026-12-remove-replaced-categories', () => {
  let testDatabase
  let db

  beforeAll(async () => {
    testDatabase = await connectToTestDatabase()
    db = testDatabase.db
    await setUpDatabase({
      db,
      locker: new LockManager(db.collection('mongo-locks')),
      logger: logger(),
      oneOffChanges: []
    })
  })

  beforeEach(async () => {
    await db.collection(collectionNames.categories).deleteMany({})
    await db.collection(collectionNames.dataAssets).deleteMany({})
  })

  afterAll(async () => {
    await testDatabase.drop()
  })

  function addCategory(code, name, createdBy = 'system') {
    return db.collection(collectionNames.categories).insertOne({
      _id: newId(),
      code,
      name,
      systemCreatedDateTime: NOW,
      systemCreatedByUserId: createdBy
    })
  }

  function addDataAssetIn(categoryCodes, identifier = 'DA11111') {
    return db.collection(collectionNames.dataAssets).insertOne({
      ...validDocument('dataAssets'),
      identifier,
      titleName: `Example data asset ${identifier}`,
      categoryCodes
    })
  }

  async function categoryCodes() {
    const categories = await db
      .collection(collectionNames.categories)
      .find({})
      .sort({ code: 1 })
      .toArray()
    return categories.map(({ code }) => code)
  }

  function run(log = logger()) {
    return removeReplacedCategories.run({ db, logger: log, now: NOW })
  }

  test('is named as the one-off change that removes the categories the workbook replaced', () => {
    expect(removeReplacedCategories.name).toBe(
      '2026-12-remove-replaced-categories'
    )
    expect(REPLACED_CATEGORY_CODES).toEqual(['CATTLE', 'PIGS', 'SHEEP'])
  })

  test('removes a seeded category that no data asset uses, logging each at info', async () => {
    await addCategory('CATTLE', 'Cattle')
    await addCategory('PIGS', 'Pigs')
    await addCategory('SHEEP', 'Sheep')
    const log = logger()

    await run(log)

    expect(await categoryCodes()).toEqual([])
    expect(log.info).toHaveBeenCalledTimes(1)
    expect(log.info).toHaveBeenCalledWith(
      'Removed the categories the data architect replaced: CATTLE, PIGS, SHEEP'
    )
    expect(log.warn).not.toHaveBeenCalled()
  })

  test('keeps a category a data asset uses, and says why at warn, in any publication state', async () => {
    await addCategory('CATTLE', 'Cattle')
    await addCategory('PIGS', 'Pigs')
    await addDataAssetIn(['MOVEMENT', 'CATTLE'])
    const log = logger()

    await run(log)

    expect(await categoryCodes()).toEqual(['CATTLE'])
    expect(log.warn).toHaveBeenCalledTimes(1)
    expect(log.warn).toHaveBeenCalledWith(
      'Kept the category CATTLE, which the data architect replaced, because a data asset uses it'
    )
    expect(log.info).toHaveBeenCalledWith(
      'Removed the categories the data architect replaced: PIGS'
    )
  })

  test('keeps a category a user added with one of those codes, and says why at warn', async () => {
    await addCategory('SHEEP', 'Sheep and goats', ADMINISTRATOR_ID)
    const log = logger()

    await run(log)

    expect(await categoryCodes()).toEqual(['SHEEP'])
    expect(log.warn).toHaveBeenCalledWith(
      'Kept the category SHEEP, which the data architect replaced, because it was added by a user, not seeded'
    )
    expect(log.info).not.toHaveBeenCalled()
  })

  test('never removes another category, even one a data asset does not use', async () => {
    await addCategory('MOVEMENT', 'Animal Movement')
    await addCategory('GOATS', 'Goats', ADMINISTRATOR_ID)
    await addCategory('CATTLE', 'Cattle')

    await run()

    expect(await categoryCodes()).toEqual(['GOATS', 'MOVEMENT'])
  })

  test('does nothing, and logs nothing, when none of the 3 is there, as in a new environment', async () => {
    await addCategory('MOVEMENT', 'Animal Movement')
    const log = logger()

    await run(log)

    expect(await categoryCodes()).toEqual(['MOVEMENT'])
    expect(log.info).not.toHaveBeenCalled()
    expect(log.warn).not.toHaveBeenCalled()
  })

  test('keeps, and does not log as removed, a category that stopped being removable between the reads and the delete', async () => {
    await addCategory('CATTLE', 'Cattle')
    vi.spyOn(Collection.prototype, 'deleteOne').mockResolvedValueOnce({
      deletedCount: 0
    })
    const log = logger()

    await run(log)

    expect(await categoryCodes()).toEqual(['CATTLE'])
    expect(log.info).not.toHaveBeenCalled()
    vi.restoreAllMocks()
  })

  test('logs at error, naming the code, when a data asset starts using a category in the moment after it was removed', async () => {
    await addCategory('CATTLE', 'Cattle')
    const deleteOne = Collection.prototype.deleteOne
    vi.spyOn(Collection.prototype, 'deleteOne').mockImplementation(
      async function (...args) {
        const result = await deleteOne.apply(this, args)
        await addDataAssetIn(['MOVEMENT', 'CATTLE'])
        return result
      }
    )
    const log = logger()

    await run(log)

    expect(await categoryCodes()).toEqual([])
    expect(log.error).toHaveBeenCalledTimes(1)
    expect(log.error).toHaveBeenCalledWith(
      'The category CATTLE was removed, but a data asset now uses it: add the category again'
    )
    vi.restoreAllMocks()
  })

  test('does not log an error when no data asset uses a category after it was removed', async () => {
    await addCategory('PIGS', 'Pigs')
    const log = logger()

    await run(log)

    expect(log.error).not.toHaveBeenCalled()
  })

  test('is safe to run again', async () => {
    await addCategory('CATTLE', 'Cattle')
    await addCategory('PIGS', 'Pigs')
    await addDataAssetIn(['PIGS'])
    await run()
    const log = logger()

    await run(log)

    expect(await categoryCodes()).toEqual(['PIGS'])
    expect(log.info).not.toHaveBeenCalled()
    expect(log.warn).toHaveBeenCalledTimes(1)
  })
})
