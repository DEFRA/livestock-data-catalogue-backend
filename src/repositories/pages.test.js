import { readPageByName } from './pages.js'
import { connectToTestDatabase } from '#test/helpers/test-database.js'

const NAME_ONLY = Object.freeze({ name: 1 })

describe('#readPageByName', () => {
  let testDatabase
  let collection

  beforeAll(async () => {
    testDatabase = await connectToTestDatabase()
    collection = testDatabase.db.collection('examples')
    await collection.insertMany(
      ['beta', 'Alpha', 'Gamma', 'delta'].map((name) => ({
        name,
        internalNote: 'Never read'
      }))
    )
  })

  afterAll(async () => {
    await testDatabase.drop()
  })

  test('reads a page by name, A to Z ignoring case, only the fields asked for, with how many there are', async () => {
    const firstPage = await readPageByName(collection, {
      field: 'name',
      projection: NAME_ONLY,
      skip: 0,
      limit: 3
    })
    const secondPage = await readPageByName(collection, {
      field: 'name',
      projection: NAME_ONLY,
      skip: 3,
      limit: 3
    })

    expect(firstPage.total).toBe(4)
    expect(firstPage.documents.map(({ name }) => name)).toEqual([
      'Alpha',
      'beta',
      'delta'
    ])
    expect(Object.keys(firstPage.documents[0]).sort()).toEqual(['_id', 'name'])
    expect(secondPage).toEqual({
      total: 4,
      documents: [expect.objectContaining({ name: 'Gamma' })]
    })
  })

  test('reads a page past the last as empty, without asking MongoDB for it', async () => {
    const find = vi.spyOn(collection, 'find')

    await expect(
      readPageByName(collection, {
        field: 'name',
        projection: NAME_ONLY,
        skip: 4,
        limit: 3
      })
    ).resolves.toEqual({ total: 4, documents: [] })
    expect(find).not.toHaveBeenCalled()
  })
})
