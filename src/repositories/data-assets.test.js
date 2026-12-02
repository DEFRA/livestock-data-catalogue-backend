import { LockManager } from 'mongo-locks'

import { collectionNames } from '#/database/collection-names.js'
import { DATA_ASSET_IDENTIFIER_SEQUENCE } from '#/database/identifier-sequence.js'
import { setUpDatabase } from '#/database/set-up.js'
import { MAX_DATA_ASSET_LIST_ITEMS } from '#/common/constants/limits.js'
import { identifierAt } from '#/domain/identifiers.js'
import {
  addDataAssetChange,
  deleteDataAssetChanges
} from '#/repositories/data-asset-changes.js'
import { toDataAsset } from '#/repositories/data-asset-documents.js'
import {
  addDataAsset,
  dataAssetLockName,
  dataAssetOutcomes,
  deleteDraftDataAsset,
  findDataAsset,
  findDataAssetsByIdentifiers,
  isTitleNameInUse
} from '#/repositories/data-assets.js'
import { issueNextIdentifierPosition } from '#/repositories/identifier-sequences.js'
import { newId } from '#/repositories/ids.js'
import { findPeople } from '#/repositories/people.js'
import { findSupportingRecords } from '#/repositories/supporting-records.js'
import { validDocument } from '#test/helpers/catalogue-documents.js'
import { connectToTestDatabase } from '#test/helpers/test-database.js'

const NOW = new Date('2026-11-25T10:15:00.000Z')
const TODAY = new Date('2026-11-25T00:00:00.000Z')
const USER_ID = 'eeeeeeee-5555-4555-8555-555555555555'
const ORGANISATION_ID = '00000000-0000-4000-8000-000000000101'
const PERSON_ID = '00000000-0000-4000-8000-000000000201'

describe('#data assets repository', () => {
  let testDatabase
  let database

  beforeAll(async () => {
    testDatabase = await connectToTestDatabase()
    const { db, client } = testDatabase
    await setUpDatabase({
      db,
      locker: new LockManager(db.collection('mongo-locks')),
      logger: { info: vi.fn(), warn: vi.fn() }
    })
    database = {
      db,
      client,
      transactionsSupported: true,
      logger: { error: vi.fn(), warn: vi.fn() }
    }
  })

  afterEach(async () => {
    await database.db.collection(collectionNames.dataAssets).deleteMany({})
  })

  afterAll(async () => {
    await testDatabase.drop()
  })

  function draft(fields = {}) {
    return {
      identifier: 'DA11111',
      titleName: 'Example Animal Movements',
      description: 'Example movements between holdings',
      organisationId: ORGANISATION_ID,
      stewardPersonId: PERSON_ID,
      today: TODAY,
      ...fields
    }
  }

  const change = { userId: USER_ID, now: NOW, roleCode: 'DATA_STEWARD' }

  test('only reads and writes data assets by a data asset identifier, so a request value can never be a query operator', async () => {
    const operator = { $ne: null }

    await expect(findDataAsset(database.db, operator)).rejects.toThrow(
      TypeError
    )
    await expect(
      findDataAssetsByIdentifiers(database.db, ['DA1111L'])
    ).rejects.toThrow(TypeError)
    await expect(
      addDataAsset(database, draft({ identifier: 'DA1111I' }), change)
    ).rejects.toThrow(TypeError)
    await expect(
      deleteDraftDataAsset(database, {
        id: newId().toHexString(),
        identifier: operator,
        revision: 1
      })
    ).rejects.toThrow(TypeError)
    expect(() => dataAssetLockName('DA1111L')).toThrow(TypeError)
  })

  test('only saves text as a title or description', async () => {
    await expect(isTitleNameInUse(database.db, { $gt: '' })).rejects.toThrow(
      TypeError
    )
    await expect(
      addDataAsset(database, draft({ description: { $gt: '' } }), change)
    ).rejects.toThrow(TypeError)
  })

  test('only deletes at a revision that is a whole number', async () => {
    await expect(
      deleteDraftDataAsset(database, {
        id: newId().toHexString(),
        identifier: 'DA11111',
        revision: '1'
      })
    ).rejects.toThrow(TypeError)
  })

  test('says a draft that doesn’t exist was not found', async () => {
    const result = await deleteDraftDataAsset(database, {
      id: newId().toHexString(),
      identifier: 'DA11111',
      revision: 1
    })

    expect(result).toEqual({ outcome: dataAssetOutcomes.notFound })
  })

  test('reads at most a data asset’s relationships’ targets at once, and nothing for none', async () => {
    const tooMany = Array.from(
      { length: MAX_DATA_ASSET_LIST_ITEMS.relationships + 1 },
      (_value, index) => identifierAt(index)
    )

    await expect(
      findDataAssetsByIdentifiers(database.db, tooMany)
    ).rejects.toThrow(TypeError)
    expect(await findDataAssetsByIdentifiers(database.db, [])).toEqual([])
  })

  test('a missing identifier sequence is a fault, never "no identifiers remain"', async () => {
    const sequences = database.db.collection(
      collectionNames.identifierSequences
    )
    const sequence = await sequences.findOne({
      name: DATA_ASSET_IDENTIFIER_SEQUENCE
    })
    await sequences.deleteOne({ _id: sequence._id })

    try {
      await expect(issueNextIdentifierPosition(database.db)).rejects.toThrow(
        'The data asset identifier sequence is missing'
      )
    } finally {
      await sequences.insertOne(sequence)
    }
  })

  test('only writes change history entries for a data asset’s internal ID', async () => {
    await expect(
      addDataAssetChange(database.db, 'DA11111', {})
    ).rejects.toThrow(TypeError)
    await expect(
      deleteDataAssetChanges(database.db, { $ne: null })
    ).rejects.toThrow(TypeError)
  })

  test('gives a distribution with no data service without one', () => {
    const { _id, ...distribution } = validDocument(collectionNames.dataAssets)
      .distributions[0]
    delete distribution.dataServiceId

    const dataAsset = toDataAsset({
      _id: newId(),
      distributions: [{ _id, ...distribution }]
    })

    expect(dataAsset.distributions[0]).not.toHaveProperty('dataServiceId')
    expect(dataAsset.distributions[0].id).toBe(_id.toHexString())
  })

  test('reads at most 250 people, and nothing for none', async () => {
    const tooMany = Array.from({ length: 251 }, () => newId().toHexString())

    await expect(findPeople(database.db, tooMany)).rejects.toThrow(TypeError)
    expect(await findPeople(database.db, [])).toEqual([])
  })

  test('reads only keywords, information assets and data services, at most 50 at once, and nothing for none', async () => {
    const tooMany = Array.from({ length: 51 }, () => newId().toHexString())

    await expect(
      findSupportingRecords(database.db, collectionNames.keywords, tooMany)
    ).rejects.toThrow(TypeError)
    await expect(
      findSupportingRecords(database.db, collectionNames.people, [])
    ).rejects.toThrow(TypeError)
    expect(
      await findSupportingRecords(database.db, collectionNames.dataServices, [])
    ).toEqual([])
  })
})
