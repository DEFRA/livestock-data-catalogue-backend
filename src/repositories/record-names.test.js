import { collectionNames } from '#/database/collection-names.js'
import { idFromText } from '#/repositories/ids.js'
import { findRecordNames } from '#/repositories/record-names.js'
import { connectToTestDatabase } from '#test/helpers/test-database.js'

const MANY = 1201

function idAt(position) {
  return `00000000-0000-4000-8000-${String(position).padStart(12, '0')}`
}

describe('#record names repository', () => {
  let testDatabase
  let db

  beforeAll(async () => {
    testDatabase = await connectToTestDatabase()
    db = testDatabase.db
    await db.collection(collectionNames.organisations).insertMany(
      Array.from({ length: MANY }, (_, position) => ({
        _id: idFromText(idAt(position)),
        name: `Example Agency ${position}`
      }))
    )
    await db.collection(collectionNames.dataServices).insertOne({
      _id: idFromText(idAt(1)),
      titleName: 'Example Service'
    })
  })

  afterAll(async () => {
    await testDatabase.drop()
  })

  test('gives the name of each record that exists, by internal ID', async () => {
    const names = await findRecordNames(db, collectionNames.organisations, [
      idAt(0),
      idAt(0),
      idAt(5),
      '00000000-0000-4000-8000-ffffffffffff'
    ])

    expect(names).toEqual(
      new Map([
        [idAt(0), 'Example Agency 0'],
        [idAt(5), 'Example Agency 5']
      ])
    )
  })

  test('names a data service by its title', async () => {
    const names = await findRecordNames(db, collectionNames.dataServices, [
      idAt(1)
    ])

    expect(names).toEqual(new Map([[idAt(1), 'Example Service']]))
  })

  test('reads more records than one read holds, in groups', async () => {
    const ids = Array.from({ length: MANY }, (_, position) => idAt(position))

    const names = await findRecordNames(db, collectionNames.organisations, ids)

    expect(names.size).toBe(MANY)
  })

  test('reads nothing for no IDs', async () => {
    expect(
      await findRecordNames(db, collectionNames.organisations, [])
    ).toEqual(new Map())
  })

  test('refuses a collection with no names to show', async () => {
    await expect(
      findRecordNames(db, collectionNames.keywords, [idAt(0)])
    ).rejects.toThrow('keywords has no names to show')
  })
})
