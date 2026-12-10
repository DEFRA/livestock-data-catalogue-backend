import { LockManager } from 'mongo-locks'
import { Collection, MongoServerError, UUID } from 'mongodb'

import { connectToTestDatabase } from '#test/helpers/test-database.js'
import { collectionNames } from '#/database/collection-names.js'
import { setUpDatabase } from '#/database/set-up.js'
import { referenceValues } from '#/reference-data/reference-values.js'
import {
  addReferenceValue,
  findKnownCodes,
  listReferenceValues,
  referenceValueExists
} from '#/repositories/reference-values.js'

const SET_UP_AT = new Date('2026-12-01T08:00:00.000Z')
const ADDED_AT = new Date('2026-12-01T10:30:00.000Z')
const ADMINISTRATOR_ID = 'eeeeeeee-5555-4555-8555-555555555555'
const ADDED_BY = { userId: ADMINISTRATOR_ID, now: ADDED_AT }

const { domains, categories, distributionFormats, licences } = collectionNames

describe('#reference values repository', () => {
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

  afterAll(async () => {
    await testDatabase.drop()
  })

  // Only values this file adds are removed, so the seeded lists stay
  afterEach(async () => {
    await Promise.all(
      [domains, categories, licences].map((collectionName) =>
        db
          .collection(collectionName)
          .deleteMany({ systemCreatedByUserId: ADMINISTRATOR_ID })
      )
    )
  })

  describe('listing a reference list', () => {
    test('gives every value by name, A to Z, ignoring case', async () => {
      await addReferenceValue(
        db,
        domains,
        { code: 'AQUA', name: 'aquaculture' },
        ADDED_BY
      )

      const values = await listReferenceValues(db, domains)
      const names = values.map(({ name }) => name)

      expect(names.slice(0, 5)).toEqual([
        'Address',
        'Animal',
        'Animal Health',
        'aquaculture',
        'Assurance'
      ])
      expect(values).toHaveLength(referenceValues[domains].length + 1)
    })

    test('gives each value’s fields and when it was created, never its internal ID or who created it', async () => {
      const values = await listReferenceValues(db, domains)

      expect(values).toContainEqual({
        code: 'ANIMAL',
        name: 'Animal',
        systemCreatedDateTime: SET_UP_AT
      })
      for (const value of values) {
        expect(value).not.toHaveProperty('_id')
        expect(value).not.toHaveProperty('systemCreatedByUserId')
      }
    })

    test('gives the fields only some lists have, such as a format’s media type', async () => {
      const formats = await listReferenceValues(db, distributionFormats)

      expect(formats).toContainEqual(
        expect.objectContaining({ code: 'CSV', mediaType: 'text/csv' })
      )
    })

    test('refuses a collection that isn’t a reference list', async () => {
      await expect(
        listReferenceValues(db, collectionNames.people)
      ).rejects.toThrow(TypeError)
    })
  })

  describe('adding a value', () => {
    test('saves it with a new internal ID, who added it and when, and gives back what the API shows', async () => {
      const result = await addReferenceValue(
        db,
        categories,
        {
          code: 'WELFARE_CHECKS',
          name: 'Welfare checks',
          description: 'An example category',
          vocabularyReference: 'https://vocabulary.example.gov.uk/welfare'
        },
        ADDED_BY
      )

      expect(result).toEqual({
        added: true,
        value: {
          code: 'WELFARE_CHECKS',
          name: 'Welfare checks',
          description: 'An example category',
          vocabularyReference: 'https://vocabulary.example.gov.uk/welfare',
          systemCreatedDateTime: ADDED_AT
        }
      })

      const saved = await db
        .collection(categories)
        .findOne({ code: 'WELFARE_CHECKS' })
      expect(saved._id).toBeInstanceOf(UUID)
      expect(saved).toMatchObject({
        systemCreatedByUserId: ADMINISTRATOR_ID,
        systemCreatedDateTime: ADDED_AT
      })
    })

    test.each([
      [
        'a code in use',
        { code: 'ANIMAL', name: 'Animals' },
        { codeInUse: true, nameInUse: false }
      ],
      [
        'a name in use, differing only in case',
        { code: 'ANIMALS', name: 'aNiMaL' },
        { codeInUse: false, nameInUse: true }
      ],
      [
        'a code and a name in use',
        { code: 'ANIMAL', name: 'ANIMAL' },
        { codeInUse: true, nameInUse: true }
      ]
    ])(
      'adds nothing and says what is in use, for %s',
      async (_description, value, inUse) => {
        const result = await addReferenceValue(db, domains, value, ADDED_BY)

        expect(result).toEqual({ added: false, ...inUse })
        expect(
          await db
            .collection(domains)
            .countDocuments({ systemCreatedByUserId: ADMINISTRATOR_ID })
        ).toBe(0)
      }
    )

    test('says what the unique index refused if the value in use can’t be found again', async () => {
      const refused = new MongoServerError({
        code: 11000,
        keyPattern: { name: 1 }
      })
      const collection = {
        insertOne: vi.fn().mockRejectedValue(refused),
        countDocuments: vi.fn().mockResolvedValue(0)
      }
      const fakeDb = { collection: () => collection }

      const result = await addReferenceValue(
        fakeDb,
        domains,
        { code: 'WELFARE', name: 'Welfare' },
        ADDED_BY
      )

      expect(result).toEqual({
        added: false,
        codeInUse: false,
        nameInUse: true
      })
    })

    test('says what is in use when the database doesn’t say which index refused the value', async () => {
      const refused = new MongoServerError({ code: 11000 })
      const collection = {
        insertOne: vi.fn().mockRejectedValue(refused),
        countDocuments: vi
          .fn()
          .mockResolvedValueOnce(1)
          .mockResolvedValueOnce(0)
      }
      const fakeDb = { collection: () => collection }

      const result = await addReferenceValue(
        fakeDb,
        domains,
        { code: 'ANIMAL', name: 'Welfare' },
        ADDED_BY
      )

      expect(result).toEqual({
        added: false,
        codeInUse: true,
        nameInUse: false
      })
    })

    test('passes on a duplicate key that is neither the code nor the name, so it is never reported as in use', async () => {
      const refused = new MongoServerError({
        code: 11000,
        keyPattern: { _id: 1 }
      })
      const collection = {
        insertOne: vi.fn().mockRejectedValue(refused),
        countDocuments: vi.fn().mockResolvedValue(0)
      }
      const fakeDb = { collection: () => collection }

      await expect(
        addReferenceValue(
          fakeDb,
          domains,
          { code: 'WELFARE', name: 'Welfare' },
          ADDED_BY
        )
      ).rejects.toBe(refused)
    })

    test('passes on any other failure, such as the database refusing the document', async () => {
      await expect(
        addReferenceValue(
          db,
          domains,
          { code: 'not a code', name: 'Welfare' },
          ADDED_BY
        )
      ).rejects.toThrow(MongoServerError)
    })

    test.each([
      [
        'a collection that isn’t a reference list',
        collectionNames.people,
        { code: 'A', name: 'A' }
      ],
      [
        'a field the list doesn’t have',
        licences,
        { code: 'A', name: 'A', description: 'Licences have none' }
      ],
      [
        'a field that isn’t text',
        domains,
        { code: 'A', name: 'A', description: { $ne: null } }
      ],
      ['no code', domains, { name: 'A' }],
      ['no name', domains, { code: 'A' }]
    ])(
      'refuses %s before reaching the database',
      async (_description, collectionName, value) => {
        await expect(
          addReferenceValue(db, collectionName, value, ADDED_BY)
        ).rejects.toThrow(TypeError)
      }
    )
  })

  describe('finding which codes a list holds', () => {
    test('gives the codes in the list, each once, and leaves out the rest', async () => {
      await addReferenceValue(
        db,
        domains,
        { code: 'AQUA', name: 'Aquaculture' },
        ADDED_BY
      )

      const known = await findKnownCodes(db, domains, [
        'ANIMAL',
        'WEATHER',
        'AQUA',
        'ANIMAL'
      ])

      expect(known.sort()).toEqual(['ANIMAL', 'AQUA'])
    })

    test('reads from the primary only when asked, such as right after seeding', async () => {
      const find = vi.spyOn(Collection.prototype, 'find')

      await findKnownCodes(db, domains, ['ANIMAL'])
      await findKnownCodes(db, domains, ['ANIMAL'], { fromPrimary: true })

      expect(find.mock.calls[0][1].readPreference).toBeUndefined()
      expect(find.mock.calls[1][1].readPreference).toBe('primary')
      find.mockRestore()
    })

    test('gives none for no codes, without asking MongoDB', async () => {
      const find = vi.spyOn(
        db.collection(domains).constructor.prototype,
        'find'
      )

      await expect(findKnownCodes(db, domains, [])).resolves.toEqual([])
      expect(find).not.toHaveBeenCalled()
      find.mockRestore()
    })

    test.each([
      ['a query operator', [{ $ne: null }]],
      ['text that is not a code', ['animal']],
      ['something that is not a list', 'ANIMAL'],
      ['more than 50 codes', Array.from({ length: 51 }, () => 'ANIMAL')]
    ])('refuses %s', async (_scenario, codes) => {
      await expect(findKnownCodes(db, domains, codes)).rejects.toThrow(
        TypeError
      )
    })

    test('refuses a collection that is not a reference list', async () => {
      await expect(
        findKnownCodes(db, collectionNames.organisations, ['ANIMAL'])
      ).rejects.toThrow(TypeError)
    })
  })

  describe('checking a code', () => {
    test('finds a seeded value’s code, and one an administrator added', async () => {
      await addReferenceValue(
        db,
        domains,
        { code: 'AQUA', name: 'Aquaculture' },
        ADDED_BY
      )

      await expect(referenceValueExists(db, domains, 'ANIMAL')).resolves.toBe(
        true
      )
      await expect(referenceValueExists(db, domains, 'AQUA')).resolves.toBe(
        true
      )
    })

    test('does not find a code that is not in the list, or differs in case', async () => {
      await expect(
        referenceValueExists(db, collectionNames.organisationTypes, 'CHARITY')
      ).resolves.toBe(false)
      await expect(referenceValueExists(db, domains, 'animal')).resolves.toBe(
        false
      )
    })

    test('refuses a code that is not text, or a collection that is not a reference list', async () => {
      await expect(
        referenceValueExists(db, domains, { $ne: null })
      ).rejects.toThrow(TypeError)
      await expect(
        referenceValueExists(db, collectionNames.organisations, 'ANIMAL')
      ).rejects.toThrow(TypeError)
    })
  })
})
