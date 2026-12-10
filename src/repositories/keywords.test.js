import { LockManager } from 'mongo-locks'
import { Collection, MongoServerError, ReadPreference } from 'mongodb'

import { collectionNames } from '#/database/collection-names.js'
import { setUpDatabase } from '#/database/set-up.js'
import { findOrAddKeyword, listKeywords } from '#/repositories/keywords.js'
import { connectToTestDatabase } from '#test/helpers/test-database.js'

const SET_UP_AT = new Date('2026-12-01T08:00:00.000Z')
const ADDED_AT = new Date('2026-12-01T10:30:00.000Z')
const STEWARD_ID = 'eeeeeeee-5555-4555-8555-555555555555'
const ADDED_BY = { userId: STEWARD_ID, now: ADDED_AT }
const DUPLICATE_KEY = 11000

describe('#keywords repository', () => {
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
    await db.collection(collectionNames.keywords).deleteMany({})
  })

  afterAll(async () => {
    await testDatabase.drop()
  })

  async function add(name, languageCode = 'en') {
    const { keyword } = await findOrAddKeyword(
      db,
      { name, languageCode },
      ADDED_BY
    )
    return keyword
  }

  describe('findOrAddKeyword', () => {
    test('adds a new keyword, with who added it and when, and shows only its name, language and creation time', async () => {
      const result = await findOrAddKeyword(
        db,
        { name: 'gwartheg', languageCode: 'cy' },
        ADDED_BY
      )

      expect(result).toEqual({
        added: true,
        keyword: {
          id: expect.stringMatching(/^[\da-f-]{36}$/),
          name: 'gwartheg',
          languageCode: 'cy',
          systemCreatedDateTime: ADDED_AT
        }
      })
      const stored = await db
        .collection(collectionNames.keywords)
        .findOne({ name: 'gwartheg' })
      expect(stored.systemCreatedByUserId).toBe(STEWARD_ID)
    })

    test.each([['cattle'], ['CATTLE'], ['Cattle']])(
      'S14: reuses an existing keyword whose name is %j ignoring case, keeping its own name and language',
      async (name) => {
        const existing = await add('Cattle', 'en')

        const result = await findOrAddKeyword(
          db,
          { name, languageCode: 'cy' },
          ADDED_BY
        )

        expect(result).toEqual({ added: false, keyword: existing })
        expect(
          await db.collection(collectionNames.keywords).countDocuments({})
        ).toBe(1)
      }
    )

    test('A6: when someone else adds the same keyword first, the unique index refuses this one, and it returns theirs', async () => {
      const theirs = await add('Example sheep')
      const findOne = vi.spyOn(Collection.prototype, 'findOne')
      // As if this request looked before the other was saved
      findOne.mockResolvedValueOnce(null)

      const result = await findOrAddKeyword(
        db,
        { name: 'example SHEEP', languageCode: 'en' },
        ADDED_BY
      )

      expect(result).toEqual({ added: false, keyword: theirs })
      expect(
        await db.collection(collectionNames.keywords).countDocuments({})
      ).toBe(1)
    })

    test('reads the existing keyword from the primary, so one added a moment ago is found', async () => {
      const findOne = vi.spyOn(Collection.prototype, 'findOne')

      await add('Example goats')

      expect(findOne.mock.calls[0][1].readPreference).toBe(
        ReadPreference.PRIMARY
      )
    })

    test('throws the refusal if the keyword the unique index refused for is somehow not there', async () => {
      await add('Example pigs')
      vi.spyOn(Collection.prototype, 'findOne').mockResolvedValue(null)

      await expect(add('Example pigs')).rejects.toMatchObject({
        code: DUPLICATE_KEY
      })
    })

    test('throws any other failure to add', async () => {
      const failure = new MongoServerError({ message: 'Example failure' })
      vi.spyOn(Collection.prototype, 'insertOne').mockRejectedValue(failure)

      await expect(add('Example horses')).rejects.toBe(failure)
    })

    test.each([
      [{ name: 'x'.repeat(201), languageCode: 'en' }],
      [{ name: 42, languageCode: 'en' }],
      [{ name: 'Example', languageCode: 'fr' }]
    ])('refuses %j, which the route never sends', async (keyword) => {
      await expect(findOrAddKeyword(db, keyword, ADDED_BY)).rejects.toThrow(
        TypeError
      )
    })
  })

  describe('listKeywords', () => {
    beforeEach(async () => {
      for (const name of ['sheep', 'Cattle', 'calves', 'cat (domestic)']) {
        await add(name)
      }
    })

    test('lists every keyword by name A to Z, ignoring case, with the total', async () => {
      const { total, keywords } = await listKeywords(db, {
        nameStart: '',
        skip: 0,
        limit: 10
      })

      expect(total).toBe(4)
      expect(keywords.map(({ name }) => name)).toEqual([
        'calves',
        'cat (domestic)',
        'Cattle',
        'sheep'
      ])
    })

    test('lists only the keywords whose name starts with the text, ignoring case', async () => {
      const { total, keywords } = await listKeywords(db, {
        nameStart: 'CAT',
        skip: 0,
        limit: 10
      })

      expect(total).toBe(2)
      expect(keywords.map(({ name }) => name)).toEqual([
        'cat (domestic)',
        'Cattle'
      ])
    })

    test('uses the name index’s collation, so the count and the page ignore case as find-or-add does', async () => {
      const count = vi.spyOn(Collection.prototype, 'countDocuments')
      const find = vi.spyOn(Collection.prototype, 'find')

      await listKeywords(db, { nameStart: 'CA', skip: 0, limit: 10 })

      expect(count.mock.calls[0][1].collation).toEqual({
        locale: 'en',
        strength: 2
      })
      expect(find.mock.calls[0][1].collation).toEqual({
        locale: 'en',
        strength: 2
      })
    })

    test('a name that only starts with the same letters as the text, but has others before it, isn’t found', async () => {
      await add('bobcat')

      const { keywords } = await listKeywords(db, {
        nameStart: 'cat',
        skip: 0,
        limit: 10
      })

      expect(keywords.map(({ name }) => name)).toEqual([
        'cat (domestic)',
        'Cattle'
      ])
    })

    test('matches accents in the text loosely, as the collation compares base letters first', async () => {
      await add('Café crème')
      await add('cafeteria')

      const plain = await listKeywords(db, {
        nameStart: 'cafe',
        skip: 0,
        limit: 10
      })
      const accented = await listKeywords(db, {
        nameStart: 'café',
        skip: 0,
        limit: 10
      })

      expect(plain.keywords.map(({ name }) => name)).toEqual([
        'Café crème',
        'cafeteria'
      ])
      expect(accented.keywords.map(({ name }) => name)).toEqual([
        'Café crème',
        'cafeteria'
      ])
    })

    test('refuses a noncharacter, which the routes never send, so the range’s upper bound is always its own', async () => {
      await expect(
        listKeywords(db, { nameStart: 'cat\uFFFF', skip: 0, limit: 10 })
      ).rejects.toThrow(TypeError)
    })

    test('matches the text literally, so pattern characters find only themselves', async () => {
      const literal = await listKeywords(db, {
        nameStart: 'cat (',
        skip: 0,
        limit: 10
      })
      const pattern = await listKeywords(db, {
        nameStart: '.*',
        skip: 0,
        limit: 10
      })

      expect(literal.keywords.map(({ name }) => name)).toEqual([
        'cat (domestic)'
      ])
      expect(pattern.total).toBe(0)
    })

    test('gives a page, and no keywords for a page past the last, with the total', async () => {
      const second = await listKeywords(db, {
        nameStart: '',
        skip: 2,
        limit: 2
      })
      const past = await listKeywords(db, {
        nameStart: '',
        skip: 4,
        limit: 2
      })

      expect(second.keywords.map(({ name }) => name)).toEqual([
        'Cattle',
        'sheep'
      ])
      expect(past).toEqual({ total: 4, keywords: [] })
    })

    test('refuses text the route never sends', async () => {
      await expect(
        listKeywords(db, { nameStart: 'x'.repeat(201), skip: 0, limit: 10 })
      ).rejects.toThrow(TypeError)
    })
  })
})
