import { LockManager } from 'mongo-locks'
import { Collection, MongoServerError } from 'mongodb'

import { collectionNames } from '#/database/collection-names.js'
import { setUpDatabase } from '#/database/set-up.js'
import {
  addInformationAsset,
  listInformationAssets
} from '#/repositories/information-assets.js'
import { connectToTestDatabase } from '#test/helpers/test-database.js'

const SET_UP_AT = new Date('2026-12-01T08:00:00.000Z')
const ADDED_AT = new Date('2026-12-01T10:30:00.000Z')
const ADDED_BY = {
  userId: 'eeeeeeee-5555-4555-8555-555555555555',
  now: ADDED_AT
}

function fields(name, overrides = {}) {
  return {
    name,
    retentionPeriodDescription: 'Kept for 7 years',
    securityClassificationCode: 'OFFICIAL',
    ...overrides
  }
}

describe('#information assets repository', () => {
  let testDatabase
  let db

  beforeAll(async () => {
    testDatabase = await connectToTestDatabase()
    db = testDatabase.db
    await setUpDatabase({
      db,
      locker: new LockManager(db.collection('mongo-locks')),
      logger: { info: vi.fn(), warn: vi.fn() },
      now: () => SET_UP_AT,
      oneOffChanges: []
    })
  })

  afterEach(async () => {
    vi.restoreAllMocks()
    await db.collection(collectionNames.informationAssets).deleteMany({})
  })

  afterAll(async () => {
    await testDatabase.drop()
  })

  test('adds one, at revision 1, and shows only what the API shows', async () => {
    const result = await addInformationAsset(
      db,
      fields('Example records'),
      ADDED_BY
    )

    expect(result).toEqual({
      added: true,
      informationAsset: {
        id: expect.stringMatching(/^[\da-f-]{36}$/),
        name: 'Example records',
        retentionPeriodDescription: 'Kept for 7 years',
        securityClassificationCode: 'OFFICIAL',
        systemCreatedDateTime: ADDED_AT,
        systemUpdatedDateTime: ADDED_AT,
        systemRevisionNumber: 1
      }
    })
  })

  test('doesn’t add one whose name is in use, ignoring case', async () => {
    await addInformationAsset(db, fields('Example records'), ADDED_BY)

    expect(
      await addInformationAsset(db, fields('EXAMPLE RECORDS'), ADDED_BY)
    ).toEqual({ added: false })
  })

  test('throws any other failure', async () => {
    const failure = new MongoServerError({ message: 'Example failure' })
    vi.spyOn(Collection.prototype, 'insertOne').mockRejectedValue(failure)

    await expect(
      addInformationAsset(db, fields('Example records'), ADDED_BY)
    ).rejects.toBe(failure)
  })

  test.each([
    [fields('Example', { securityClassificationCode: 'SECRETIVE' })],
    [fields('Example', { retentionPeriodDescription: 7 })],
    [{ ...fields('Example'), $where: 'x' }],
    [{ name: 'Example' }]
  ])('refuses %j, which the route never sends', async (value) => {
    await expect(addInformationAsset(db, value, ADDED_BY)).rejects.toThrow(
      TypeError
    )
  })

  test('lists a page by name A to Z, with the total', async () => {
    for (const name of ['Example c', 'example a', 'Example b']) {
      await addInformationAsset(db, fields(name), ADDED_BY)
    }

    const { total, informationAssets } = await listInformationAssets(db, {
      skip: 1,
      limit: 1
    })

    expect(total).toBe(3)
    expect(informationAssets.map(({ name }) => name)).toEqual(['Example b'])
  })
})
