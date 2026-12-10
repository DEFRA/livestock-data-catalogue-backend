import { LockManager } from 'mongo-locks'
import { MongoServerError, ReadPreference, UUID } from 'mongodb'

import { collectionNames } from '#/database/collection-names.js'
import { setUpDatabase } from '#/database/set-up.js'
import {
  addDeliveryGroup,
  changeDeliveryGroup,
  findDeliveryGroup,
  findDeliveryGroups,
  listDeliveryGroups
} from '#/repositories/delivery-groups.js'
import { isDuplicateKeyOn } from '#/repositories/duplicate-keys.js'
import { idToText } from '#/repositories/ids.js'
import { revisionOutcomes } from '#/repositories/system-attributes.js'
import { connectToTestDatabase } from '#test/helpers/test-database.js'

const SET_UP_AT = new Date('2026-12-01T08:00:00.000Z')
const ADDED_AT = new Date('2026-12-01T10:30:00.000Z')
const CHANGED_AT = new Date('2026-12-02T11:00:00.000Z')
const ADMINISTRATOR_ID = 'eeeeeeee-5555-4555-8555-555555555555'
const OTHER_ADMINISTRATOR_ID = 'ffffffff-6666-4666-8666-666666666666'
const ADDED_BY = { userId: ADMINISTRATOR_ID, now: ADDED_AT }
// Organisations aren't checked here: the route checks the organisation
// exists before it adds a delivery group
const ORGANISATION_ID = '00000000-0000-4000-8000-000000000002'
const UNKNOWN_ID = '00000000-0000-4000-8000-0000000000ff'

describe('#delivery groups repository', () => {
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
    await db.collection(collectionNames.deliveryGroups).deleteMany({})
  })

  afterAll(async () => {
    await testDatabase.drop()
  })

  async function add(name, fields = {}) {
    const { deliveryGroup } = await addDeliveryGroup(
      db,
      { name, organisationId: ORGANISATION_ID, ...fields },
      ADDED_BY
    )
    return deliveryGroup
  }

  function storedDocument(id) {
    return db
      .collection(collectionNames.deliveryGroups)
      .findOne({ _id: new UUID(id) })
  }

  describe('adding a delivery group', () => {
    test('saves it with who added it and when, at revision 1, and gives it back with text IDs and without who added it', async () => {
      const result = await addDeliveryGroup(
        db,
        {
          name: 'Example Delivery Group',
          description: 'A made-up delivery group',
          organisationId: ORGANISATION_ID
        },
        ADDED_BY
      )

      expect(result).toEqual({
        added: true,
        deliveryGroup: {
          id: expect.stringMatching(/^[\da-f-]{36}$/),
          name: 'Example Delivery Group',
          description: 'A made-up delivery group',
          organisationId: ORGANISATION_ID,
          systemCreatedDateTime: ADDED_AT,
          systemUpdatedDateTime: ADDED_AT,
          systemRevisionNumber: 1
        }
      })

      const stored = await storedDocument(result.deliveryGroup.id)
      expect(stored._id).toBeInstanceOf(UUID)
      expect(stored.organisationId).toBeInstanceOf(UUID)
      expect(idToText(stored.organisationId)).toBe(ORGANISATION_ID)
      expect(stored.systemCreatedByUserId).toBe(ADMINISTRATOR_ID)
      expect(stored.systemUpdatedByUserId).toBe(ADMINISTRATOR_ID)
    })

    test.each([
      'Example Delivery Group',
      'example delivery group',
      'EXAMPLE DELIVERY GROUP'
    ])(
      'does not add %s when Example Delivery Group is in use, ignoring case',
      async (name) => {
        await add('Example Delivery Group')

        await expect(
          addDeliveryGroup(
            db,
            { name, organisationId: ORGANISATION_ID },
            ADDED_BY
          )
        ).resolves.toEqual({ added: false })
      }
    )

    test.each([
      ['a name that is not text', { name: { $ne: null } }],
      ['a field delivery groups do not have', { colour: 'green' }],
      [
        'an organisation that is not an internal ID',
        { organisationId: { $ne: null } }
      ],
      [
        'an organisation in capitals',
        { organisationId: UNKNOWN_ID.toUpperCase() }
      ],
      ['a description that is not text', { description: 7 }]
    ])(
      'refuses %s, so nothing else can reach the database',
      async (_scenario, fields) => {
        await expect(
          addDeliveryGroup(
            db,
            {
              name: 'Example Delivery Group',
              organisationId: ORGANISATION_ID,
              ...fields
            },
            ADDED_BY
          )
        ).rejects.toThrow(TypeError)
        expect(
          await db.collection(collectionNames.deliveryGroups).countDocuments()
        ).toBe(0)
      }
    )

    test('passes on any other failure', async () => {
      // The database's validator refuses a name over 200 characters
      await expect(add('N'.repeat(201))).rejects.toThrow(MongoServerError)
    })
  })

  describe('reading delivery groups', () => {
    test('lists a page of them by name, A to Z, ignoring case, with how many there are', async () => {
      for (const name of ['beta', 'Alpha', 'Gamma', 'delta']) {
        await add(name)
      }

      const firstPage = await listDeliveryGroups(db, { skip: 0, limit: 3 })
      const secondPage = await listDeliveryGroups(db, { skip: 3, limit: 3 })

      expect(firstPage.total).toBe(4)
      expect(firstPage.deliveryGroups.map(({ name }) => name)).toEqual([
        'Alpha',
        'beta',
        'delta'
      ])
      expect(secondPage.deliveryGroups.map(({ name }) => name)).toEqual([
        'Gamma'
      ])
    })

    test('gives each as it was added, without who added or changed it', async () => {
      const added = await add('Example Delivery Group')

      const {
        deliveryGroups: [deliveryGroup]
      } = await listDeliveryGroups(db, { skip: 0, limit: 10 })

      expect(deliveryGroup).toEqual(added)
      expect(Object.keys(deliveryGroup).sort()).toEqual([
        'id',
        'name',
        'organisationId',
        'systemCreatedDateTime',
        'systemRevisionNumber',
        'systemUpdatedDateTime'
      ])
    })

    test('gives an empty page when there are none', async () => {
      await expect(
        listDeliveryGroups(db, { skip: 0, limit: 10 })
      ).resolves.toEqual({ total: 0, deliveryGroups: [] })
    })

    test('finds one by its internal ID, or null', async () => {
      const added = await add('Example Delivery Group')

      await expect(findDeliveryGroup(db, added.id)).resolves.toEqual(added)
      await expect(findDeliveryGroup(db, UNKNOWN_ID)).resolves.toBeNull()
    })

    test('finds several by their internal IDs, each once, leaving out an ID that names none', async () => {
      const first = await add('Example Delivery Group')
      const second = await add('Example Other Delivery Group')

      const found = await findDeliveryGroups(db, [
        second.id,
        UNKNOWN_ID,
        first.id,
        second.id
      ])

      expect(found.sort((a, b) => a.name.localeCompare(b.name))).toEqual([
        first,
        second
      ])
      await expect(findDeliveryGroups(db, [])).resolves.toEqual([])
    })

    test('refuses to read more than a page of them at once', async () => {
      const ids = Array.from({ length: 101 }, () => UNKNOWN_ID)

      await expect(findDeliveryGroups(db, ids)).rejects.toThrow(TypeError)
      await expect(findDeliveryGroups(db, UNKNOWN_ID)).rejects.toThrow(
        TypeError
      )
    })

    test('reads one a change is checked against from the primary, so a secondary that is behind cannot give an old revision', async () => {
      const added = await add('Example Delivery Group')
      const findOne = vi.spyOn(
        db.collection(collectionNames.deliveryGroups).constructor.prototype,
        'findOne'
      )

      await expect(
        findDeliveryGroup(db, added.id, { forChange: true })
      ).resolves.toEqual(added)
      await findDeliveryGroup(db, added.id)

      expect(findOne.mock.calls[0][1].readPreference).toBe(
        ReadPreference.PRIMARY
      )
      expect(findOne.mock.calls[1][1]).not.toHaveProperty('readPreference')
    })
  })

  describe('changing a delivery group', () => {
    function change(deliveryGroup, changes) {
      return changeDeliveryGroup(db, {
        id: deliveryGroup.id,
        revision: deliveryGroup.systemRevisionNumber,
        set: {},
        unset: [],
        userId: OTHER_ADMINISTRATOR_ID,
        now: CHANGED_AT,
        ...changes
      })
    }

    test('renames it and removes its description, records who changed it and when, and moves it to the next revision', async () => {
      const deliveryGroup = await add('Example Delivery Group', {
        description: 'A made-up delivery group'
      })

      const result = await change(deliveryGroup, {
        set: { name: 'Example Livestock Delivery Group' },
        unset: ['description']
      })

      expect(result).toEqual({
        outcome: revisionOutcomes.updated,
        deliveryGroup: {
          id: deliveryGroup.id,
          name: 'Example Livestock Delivery Group',
          organisationId: ORGANISATION_ID,
          systemCreatedDateTime: ADDED_AT,
          systemUpdatedDateTime: CHANGED_AT,
          systemRevisionNumber: 2
        }
      })
      const stored = await storedDocument(deliveryGroup.id)
      expect(stored).not.toHaveProperty('description')
      expect(stored.systemCreatedByUserId).toBe(ADMINISTRATOR_ID)
      expect(stored.systemUpdatedByUserId).toBe(OTHER_ADMINISTRATOR_ID)
    })

    test('saves nothing when someone else saved first', async () => {
      const deliveryGroup = await add('Example Delivery Group')
      await change(deliveryGroup, { set: { name: 'First change' } })

      await expect(
        change(deliveryGroup, { set: { name: 'Second change' } })
      ).resolves.toEqual({ outcome: revisionOutcomes.revisionMismatch })
      expect((await storedDocument(deliveryGroup.id)).name).toBe('First change')
    })

    test('says when there is no delivery group to change', async () => {
      await expect(
        change(
          { id: UNKNOWN_ID, systemRevisionNumber: 1 },
          { set: { name: 'Example Delivery Group' } }
        )
      ).resolves.toEqual({ outcome: revisionOutcomes.notFound })
    })

    test('does not rename one to another’s name, ignoring case, and throws the duplicate key error', async () => {
      await add('Example Delivery Group')
      const other = await add('Other Delivery Group')

      const error = await change(other, {
        set: { name: 'EXAMPLE DELIVERY GROUP' }
      }).catch((thrown) => thrown)

      expect(isDuplicateKeyOn(error, 'name')).toBe(true)
      expect((await storedDocument(other.id)).name).toBe('Other Delivery Group')
    })

    test('never moves it to another organisation', async () => {
      const deliveryGroup = await add('Example Delivery Group')

      await expect(
        change(deliveryGroup, { set: { organisationId: UNKNOWN_ID } })
      ).rejects.toThrow(TypeError)
      expect(
        idToText((await storedDocument(deliveryGroup.id)).organisationId)
      ).toBe(ORGANISATION_ID)
    })

    test.each(['name', 'organisationId', 'colour'])(
      'refuses to remove %s',
      async (field) => {
        const deliveryGroup = await add('Example Delivery Group')

        await expect(change(deliveryGroup, { unset: [field] })).rejects.toThrow(
          TypeError
        )
      }
    )

    test('refuses a field that is not text', async () => {
      const deliveryGroup = await add('Example Delivery Group')

      await expect(
        change(deliveryGroup, { set: { name: { $ne: null } } })
      ).rejects.toThrow(TypeError)
    })

    test('passes on any other failure', async () => {
      const deliveryGroup = await add('Example Delivery Group')

      await expect(
        change(deliveryGroup, { set: { name: 'N'.repeat(201) } })
      ).rejects.toThrow(MongoServerError)
    })

    test('gives back only the fields the API shows, even if the record holds another', async () => {
      const deliveryGroup = await add('Example Delivery Group')
      // As if the database's validator had been refused (BQ7), so a field
      // the record shouldn't hold could be saved
      await db.command({
        collMod: collectionNames.deliveryGroups,
        validationLevel: 'off'
      })

      try {
        await db
          .collection(collectionNames.deliveryGroups)
          .updateOne(
            { _id: new UUID(deliveryGroup.id) },
            { $set: { internalNote: 'Never shown' } }
          )

        const { deliveryGroup: changed } = await change(deliveryGroup, {
          set: { name: 'Example Livestock Delivery Group' }
        })

        expect(changed).not.toHaveProperty('internalNote')
        expect(changed).not.toHaveProperty('systemUpdatedByUserId')
        expect(changed.name).toBe('Example Livestock Delivery Group')
      } finally {
        await db.command({
          collMod: collectionNames.deliveryGroups,
          validationLevel: 'strict'
        })
      }
    })
  })
})
