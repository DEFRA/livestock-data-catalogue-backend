import { LockManager } from 'mongo-locks'
import { Collection, MongoServerError } from 'mongodb'

import { collectionNames } from '#/database/collection-names.js'
import { setUpDatabase } from '#/database/set-up.js'
import {
  addDataService,
  listDataServices
} from '#/repositories/data-services.js'
import { connectToTestDatabase } from '#test/helpers/test-database.js'

const SET_UP_AT = new Date('2026-12-01T08:00:00.000Z')
const ADDED_AT = new Date('2026-12-01T10:30:00.000Z')
const ADDED_BY = {
  userId: 'eeeeeeee-5555-4555-8555-555555555555',
  now: ADDED_AT
}
const ENDPOINT = 'https://api.example.gov.uk/movements-service'

function fields(titleName, overrides = {}) {
  return { titleName, endpointReference: ENDPOINT, ...overrides }
}

describe('#data services repository', () => {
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
    await db.collection(collectionNames.dataServices).deleteMany({})
  })

  afterAll(async () => {
    await testDatabase.drop()
  })

  test('adds one, at revision 1, and shows only what the API shows', async () => {
    const result = await addDataService(
      db,
      fields('Example service', { description: 'Example description' }),
      ADDED_BY
    )

    expect(result).toEqual({
      added: true,
      dataService: {
        id: expect.stringMatching(/^[\da-f-]{36}$/),
        titleName: 'Example service',
        description: 'Example description',
        endpointReference: ENDPOINT,
        systemCreatedDateTime: ADDED_AT,
        systemUpdatedDateTime: ADDED_AT,
        systemRevisionNumber: 1
      }
    })
    const [document] = await db
      .collection(collectionNames.dataServices)
      .find({})
      .toArray()
    expect(document.systemCreatedByUserId).toBe(ADDED_BY.userId)
  })

  test('adds one with no description', async () => {
    const { dataService } = await addDataService(
      db,
      fields('Example service'),
      ADDED_BY
    )

    expect(dataService).not.toHaveProperty('description')
  })

  test('LDATSPR-69: adds one with no endpoint, and lists it', async () => {
    const { added, dataService } = await addDataService(
      db,
      { titleName: 'Example service' },
      ADDED_BY
    )

    expect(added).toBe(true)
    expect(dataService).not.toHaveProperty('endpointReference')
    const { dataServices } = await listDataServices(db, { skip: 0, limit: 10 })
    expect(dataServices).toEqual([dataService])
  })

  test('doesn’t add one whose title is in use, ignoring case', async () => {
    await addDataService(db, fields('Example service'), ADDED_BY)

    expect(
      await addDataService(db, fields('EXAMPLE SERVICE'), ADDED_BY)
    ).toEqual({ added: false })
  })

  test('throws any other failure', async () => {
    const failure = new MongoServerError({ message: 'Example failure' })
    vi.spyOn(Collection.prototype, 'insertOne').mockRejectedValue(failure)

    await expect(
      addDataService(db, fields('Example service'), ADDED_BY)
    ).rejects.toBe(failure)
  })

  test.each([
    [fields('Example', { endpointReference: 7 })],
    [fields('Example', { description: null })],
    [fields(['Example'])],
    [{ ...fields('Example'), $where: 'x' }],
    [{ ...fields('Example'), serviceType: 'REST API' }],
    [{ endpointReference: ENDPOINT }]
  ])('refuses %j, which the route never sends', async (value) => {
    await expect(addDataService(db, value, ADDED_BY)).rejects.toThrow(TypeError)
  })

  test('lists a page by title A to Z, with the total', async () => {
    for (const titleName of ['Example c', 'example a', 'Example b']) {
      await addDataService(db, fields(titleName), ADDED_BY)
    }

    const { total, dataServices } = await listDataServices(db, {
      skip: 1,
      limit: 1
    })

    expect(total).toBe(3)
    expect(dataServices.map(({ titleName }) => titleName)).toEqual([
      'Example b'
    ])
  })
})
