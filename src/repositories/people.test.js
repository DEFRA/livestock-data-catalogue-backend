import { LockManager } from 'mongo-locks'
import { ReadPreference, UUID } from 'mongodb'

import { collectionNames } from '#/database/collection-names.js'
import { setUpDatabase } from '#/database/set-up.js'
import {
  MAX_SEARCHED_ENTRA_OBJECT_IDS,
  addPerson,
  findPerson,
  findPersonIdByEntraObjectId,
  listPeople,
  listPeopleWithEntraObjectIds
} from '#/repositories/people.js'
import { connectToTestDatabase } from '#test/helpers/test-database.js'

const SET_UP_AT = new Date('2026-12-01T08:00:00.000Z')
const ADDED_AT = new Date('2026-12-01T10:30:00.000Z')
const ADMINISTRATOR_ID = 'eeeeeeee-5555-4555-8555-555555555555'
const ADDED_BY = { userId: ADMINISTRATOR_ID, now: ADDED_AT }
// Organisations aren't checked here: the route checks the organisation
// exists before it registers a person
const ORGANISATION_ID = '00000000-0000-4000-8000-000000000002'
const UNKNOWN_ID = '00000000-0000-4000-8000-0000000000ff'

// Made-up Entra Object IDs, in the order the list gives them
const FIRST_ENTRA_ID = 'aaaaaaaa-0000-4000-8000-000000000001'
const SECOND_ENTRA_ID = 'bbbbbbbb-0000-4000-8000-000000000002'
const THIRD_ENTRA_ID = 'cccccccc-0000-4000-8000-000000000003'

describe('#people repository', () => {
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
    await db.collection(collectionNames.people).deleteMany({})
  })

  afterAll(async () => {
    await testDatabase.drop()
  })

  async function add(entraObjectId) {
    const { person } = await addPerson(
      db,
      { entraObjectId, organisationId: ORGANISATION_ID },
      ADDED_BY
    )
    return person
  }

  function peopleCollectionPrototype() {
    return db.collection(collectionNames.people).constructor.prototype
  }

  describe('registering a person', () => {
    test('saves only their Entra Object ID and organisation, with who registered them and when, and gives them back without who did', async () => {
      const result = await addPerson(
        db,
        { entraObjectId: FIRST_ENTRA_ID, organisationId: ORGANISATION_ID },
        ADDED_BY
      )

      expect(result).toEqual({
        added: true,
        person: {
          id: expect.any(String),
          entraObjectId: FIRST_ENTRA_ID,
          organisationId: ORGANISATION_ID,
          systemCreatedDateTime: ADDED_AT,
          systemUpdatedDateTime: ADDED_AT,
          systemRevisionNumber: 1
        }
      })
      const stored = await db
        .collection(collectionNames.people)
        .findOne({ _id: new UUID(result.person.id) })
      expect(stored).toEqual({
        _id: new UUID(result.person.id),
        entraObjectId: FIRST_ENTRA_ID,
        organisationId: new UUID(ORGANISATION_ID),
        systemCreatedDateTime: ADDED_AT,
        systemCreatedByUserId: ADMINISTRATOR_ID,
        systemUpdatedDateTime: ADDED_AT,
        systemUpdatedByUserId: ADMINISTRATOR_ID,
        systemRevisionNumber: 1
      })
    })

    test('registers each Entra Object ID once: the unique index decides', async () => {
      await add(FIRST_ENTRA_ID)

      await expect(
        addPerson(
          db,
          { entraObjectId: FIRST_ENTRA_ID, organisationId: UNKNOWN_ID },
          ADDED_BY
        )
      ).resolves.toEqual({ added: false })
      expect(await db.collection(collectionNames.people).countDocuments()).toBe(
        1
      )
    })

    test.each([
      [
        'an Entra Object ID in capitals',
        FIRST_ENTRA_ID.toUpperCase(),
        ORGANISATION_ID
      ],
      [
        'a query operator as the Entra Object ID',
        { $ne: null },
        ORGANISATION_ID
      ],
      ['an organisation ID that is not a UUID', FIRST_ENTRA_ID, 'APHA']
    ])('refuses %s', async (_scenario, entraObjectId, organisationId) => {
      await expect(
        addPerson(db, { entraObjectId, organisationId }, ADDED_BY)
      ).rejects.toThrow(TypeError)
    })

    test('passes on any other failure', async () => {
      const failure = new Error('connection lost')
      vi.spyOn(peopleCollectionPrototype(), 'insertOne').mockRejectedValue(
        failure
      )

      await expect(add(FIRST_ENTRA_ID)).rejects.toBe(failure)
    })
  })

  describe('reading people', () => {
    test('lists a page by Entra Object ID, with how many there are', async () => {
      const third = await add(THIRD_ENTRA_ID)
      const first = await add(FIRST_ENTRA_ID)
      await add(SECOND_ENTRA_ID)

      await expect(listPeople(db, { skip: 0, limit: 2 })).resolves.toEqual({
        total: 3,
        people: [
          first,
          expect.objectContaining({ entraObjectId: SECOND_ENTRA_ID })
        ]
      })
      await expect(listPeople(db, { skip: 2, limit: 2 })).resolves.toEqual({
        total: 3,
        people: [third]
      })
    })

    test('reads a page past the last as empty, without asking for it', async () => {
      await add(FIRST_ENTRA_ID)
      const find = vi.spyOn(peopleCollectionPrototype(), 'find')

      await expect(listPeople(db, { skip: 10, limit: 10 })).resolves.toEqual({
        total: 1,
        people: []
      })
      expect(find).not.toHaveBeenCalled()
    })

    test('lists only the people with these Entra Object IDs', async () => {
      const first = await add(FIRST_ENTRA_ID)
      await add(SECOND_ENTRA_ID)
      const third = await add(THIRD_ENTRA_ID)

      await expect(
        listPeopleWithEntraObjectIds(
          db,
          [
            THIRD_ENTRA_ID,
            FIRST_ENTRA_ID,
            'dddddddd-0000-4000-8000-000000000004'
          ],
          { skip: 0, limit: 10 }
        )
      ).resolves.toEqual({ total: 2, people: [first, third] })
    })

    test('finds no one for no Entra Object IDs, without asking MongoDB', async () => {
      const count = vi.spyOn(peopleCollectionPrototype(), 'countDocuments')

      await expect(
        listPeopleWithEntraObjectIds(db, [], { skip: 0, limit: 10 })
      ).resolves.toEqual({ total: 0, people: [] })
      expect(count).not.toHaveBeenCalled()
    })

    test.each([
      [
        'more than 5,000 Entra Object IDs',
        Array.from(
          { length: MAX_SEARCHED_ENTRA_OBJECT_IDS + 1 },
          () => FIRST_ENTRA_ID
        )
      ],
      ['Entra Object IDs that are not a list', FIRST_ENTRA_ID],
      ['a query operator', [{ $ne: null }]]
    ])('refuses to search for %s', async (_scenario, entraObjectIds) => {
      await expect(
        listPeopleWithEntraObjectIds(db, entraObjectIds, { skip: 0, limit: 10 })
      ).rejects.toThrow(TypeError)
    })

    test('finds one by internal ID, or null', async () => {
      const added = await add(FIRST_ENTRA_ID)

      await expect(findPerson(db, added.id)).resolves.toEqual(added)
      await expect(findPerson(db, UNKNOWN_ID)).resolves.toBeNull()
    })

    test('finds the internal ID of the person with an Entra Object ID, from the primary, or null', async () => {
      const added = await add(FIRST_ENTRA_ID)
      const findOne = vi.spyOn(peopleCollectionPrototype(), 'findOne')

      await expect(
        findPersonIdByEntraObjectId(db, FIRST_ENTRA_ID)
      ).resolves.toBe(added.id)
      await expect(
        findPersonIdByEntraObjectId(db, SECOND_ENTRA_ID)
      ).resolves.toBeNull()
      expect(findOne.mock.calls[0][1].readPreference).toBe(
        ReadPreference.PRIMARY
      )
    })

    test('refuses an Entra Object ID that is a query operator', async () => {
      await expect(
        findPersonIdByEntraObjectId(db, { $ne: null })
      ).rejects.toThrow(TypeError)
    })
  })
})
