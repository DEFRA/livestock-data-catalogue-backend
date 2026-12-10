import { LockManager } from 'mongo-locks'
import { MongoServerError, ReadPreference, UUID } from 'mongodb'

import { MAX_ORGANISATIONS_IN_HIERARCHY } from '#/common/constants/limits.js'
import { collectionNames } from '#/database/collection-names.js'
import { setUpDatabase } from '#/database/set-up.js'
import { idToText, newId } from '#/repositories/ids.js'
import {
  HierarchyTooLargeError,
  addOrganisation,
  changeOrganisation,
  findOrganisation,
  findOrganisations,
  isNameInUse,
  listOrganisations,
  organisationExists,
  readHierarchy
} from '#/repositories/organisations.js'
import { isDuplicateKeyOn } from '#/repositories/duplicate-keys.js'
import { revisionOutcomes } from '#/repositories/system-attributes.js'
import { inTransaction } from '#/repositories/transactions.js'
import { connectToTestDatabase } from '#test/helpers/test-database.js'

const SET_UP_AT = new Date('2026-12-01T08:00:00.000Z')
const ADDED_AT = new Date('2026-12-01T10:30:00.000Z')
const CHANGED_AT = new Date('2026-12-02T11:00:00.000Z')
const ADMINISTRATOR_ID = 'eeeeeeee-5555-4555-8555-555555555555'
const OTHER_ADMINISTRATOR_ID = 'ffffffff-6666-4666-8666-666666666666'
const ADDED_BY = { userId: ADMINISTRATOR_ID, now: ADDED_AT }
const UNKNOWN_ID = '00000000-0000-4000-8000-0000000000ff'

describe('#organisations repository', () => {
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
    await db.collection(collectionNames.organisations).deleteMany({})
  })

  afterAll(async () => {
    await testDatabase.drop()
  })

  async function add(name, fields = {}) {
    const { organisation } = await addOrganisation(
      db,
      { name, organisationTypeCode: 'EXECUTIVE_AGENCY', ...fields },
      ADDED_BY
    )
    return organisation
  }

  function storedDocument(id) {
    return db
      .collection(collectionNames.organisations)
      .findOne({ _id: new UUID(id) })
  }

  describe('adding an organisation', () => {
    test('saves it with who added it and when, at revision 1, and gives it back with text IDs and without who added it', async () => {
      const parent = await add('Example Department', {
        organisationTypeCode: 'GOVERNMENT_DEPARTMENT'
      })

      const result = await addOrganisation(
        db,
        {
          name: 'Example Agency',
          abbreviatedName: 'EA',
          description: 'A made-up agency',
          websiteReference: 'https://www.example.gov.uk',
          parentOrganisationId: parent.id,
          organisationTypeCode: 'EXECUTIVE_AGENCY'
        },
        ADDED_BY
      )

      expect(result).toEqual({
        added: true,
        organisation: {
          id: expect.stringMatching(/^[\da-f-]{36}$/),
          name: 'Example Agency',
          abbreviatedName: 'EA',
          description: 'A made-up agency',
          websiteReference: 'https://www.example.gov.uk',
          parentOrganisationId: parent.id,
          organisationTypeCode: 'EXECUTIVE_AGENCY',
          systemCreatedDateTime: ADDED_AT,
          systemUpdatedDateTime: ADDED_AT,
          systemRevisionNumber: 1
        }
      })

      const stored = await storedDocument(result.organisation.id)
      expect(stored._id).toBeInstanceOf(UUID)
      expect(stored.parentOrganisationId).toBeInstanceOf(UUID)
      expect(idToText(stored.parentOrganisationId)).toBe(parent.id)
      expect(stored.systemCreatedByUserId).toBe(ADMINISTRATOR_ID)
      expect(stored.systemUpdatedByUserId).toBe(ADMINISTRATOR_ID)
    })

    test.each(['Example Agency', 'example agency', 'EXAMPLE AGENCY'])(
      'does not add %s when Example Agency is in use, ignoring case',
      async (name) => {
        await add('Example Agency')

        await expect(
          addOrganisation(
            db,
            { name, organisationTypeCode: 'EXECUTIVE_AGENCY' },
            ADDED_BY
          )
        ).resolves.toEqual({ added: false })
      }
    )

    test.each([
      ['a name that is not text', { name: { $ne: null } }],
      ['a field organisations do not have', { colour: 'green' }],
      ['a parent that is not an internal ID', { parentOrganisationId: 'x' }],
      ['an optional field that is not text', { description: 7 }]
    ])('refuses %s, so nothing else can reach the database', async (_d, f) => {
      await expect(
        addOrganisation(
          db,
          { name: 'Example Agency', organisationTypeCode: 'X', ...f },
          ADDED_BY
        )
      ).rejects.toThrow(TypeError)
      expect(
        await db.collection(collectionNames.organisations).countDocuments()
      ).toBe(0)
    })

    test('passes on any other failure', async () => {
      // The database's validator refuses a name over 200 characters
      await expect(add('N'.repeat(201))).rejects.toThrow(MongoServerError)
    })
  })

  describe('reading organisations', () => {
    test('lists a page of them by name, A to Z, ignoring case, with how many there are', async () => {
      for (const name of ['beta', 'Alpha', 'Gamma', 'delta']) {
        await add(name)
      }

      const firstPage = await listOrganisations(db, { skip: 0, limit: 3 })
      const secondPage = await listOrganisations(db, { skip: 3, limit: 3 })

      expect(firstPage.total).toBe(4)
      expect(firstPage.organisations.map(({ name }) => name)).toEqual([
        'Alpha',
        'beta',
        'delta'
      ])
      expect(secondPage.organisations.map(({ name }) => name)).toEqual([
        'Gamma'
      ])
    })

    test('gives each without who added or changed it', async () => {
      await add('Example Agency')

      const {
        organisations: [organisation]
      } = await listOrganisations(db, { skip: 0, limit: 10 })

      expect(Object.keys(organisation).sort()).toEqual([
        'id',
        'name',
        'organisationTypeCode',
        'systemCreatedDateTime',
        'systemRevisionNumber',
        'systemUpdatedDateTime'
      ])
    })

    test('reads a page past the last as empty, without asking MongoDB for it', async () => {
      await add('Example Agency')
      const find = vi.spyOn(
        db.collection(collectionNames.organisations).constructor.prototype,
        'find'
      )

      await expect(
        listOrganisations(db, { skip: 10, limit: 10 })
      ).resolves.toEqual({ total: 1, organisations: [] })
      expect(find).not.toHaveBeenCalled()
    })

    test('finds one by its internal ID, or null', async () => {
      const added = await add('Example Agency')

      await expect(findOrganisation(db, added.id)).resolves.toEqual(added)
      await expect(findOrganisation(db, UNKNOWN_ID)).resolves.toBeNull()
    })

    test('reads one a change is checked against from the primary, so a secondary that is behind cannot give an old revision', async () => {
      const added = await add('Example Agency')
      const findOne = vi.spyOn(
        db.collection(collectionNames.organisations).constructor.prototype,
        'findOne'
      )

      await expect(
        findOrganisation(db, added.id, { forChange: true })
      ).resolves.toEqual(added)
      await findOrganisation(db, added.id)

      expect(findOne.mock.calls[0][1].readPreference).toBe(
        ReadPreference.PRIMARY
      )
      expect(findOne.mock.calls[1][1]).not.toHaveProperty('readPreference')
    })

    test('says whether one exists', async () => {
      const added = await add('Example Agency')

      await expect(organisationExists(db, added.id)).resolves.toBe(true)
      await expect(organisationExists(db, UNKNOWN_ID)).resolves.toBe(false)
    })

    test('finds several by their internal IDs, each once, leaving out an ID that names none', async () => {
      const agency = await add('Example Agency')
      const department = await add('Example Department')

      const found = await findOrganisations(db, [
        agency.id,
        department.id,
        agency.id,
        UNKNOWN_ID
      ])

      expect(found.sort((a, b) => a.name.localeCompare(b.name))).toEqual([
        agency,
        department
      ])
    })

    test('reads nothing for no IDs', async () => {
      const find = vi.spyOn(
        db.collection(collectionNames.organisations).constructor.prototype,
        'find'
      )

      await expect(findOrganisations(db, [])).resolves.toEqual([])
      expect(find).not.toHaveBeenCalled()
    })

    test.each([
      ['more than 100 IDs', Array.from({ length: 101 }, () => UNKNOWN_ID)],
      ['IDs that are not a list', UNKNOWN_ID],
      ['an ID that is not a UUID', ['APHA']],
      ['a query operator', [{ $ne: null }]]
    ])('refuses %s', async (_scenario, ids) => {
      await expect(findOrganisations(db, ids)).rejects.toThrow(TypeError)
    })
  })

  describe('checking a name', () => {
    test('finds another organisation’s name, ignoring case', async () => {
      await add('Example Agency')
      const other = await add('Other Agency')

      await expect(
        isNameInUse(db, 'EXAMPLE agency', { exceptId: other.id })
      ).resolves.toBe(true)
      await expect(
        isNameInUse(db, 'Unused Agency', { exceptId: other.id })
      ).resolves.toBe(false)
    })

    test('lets an organisation keep its own name, in any case', async () => {
      const added = await add('Example Agency')

      await expect(
        isNameInUse(db, 'example AGENCY', { exceptId: added.id })
      ).resolves.toBe(false)
    })

    test('refuses a name that is not text', async () => {
      await expect(
        isNameInUse(db, { $ne: null }, { exceptId: UNKNOWN_ID })
      ).rejects.toThrow(TypeError)
    })
  })

  describe('reading the hierarchy', () => {
    test('gives every organisation’s parent, by ID', async () => {
      const department = await add('Example Department')
      const agency = await add('Example Agency', {
        parentOrganisationId: department.id
      })

      const hierarchy = await readHierarchy(db)

      expect(hierarchy).toEqual(
        new Map([
          [department.id, undefined],
          [agency.id, department.id]
        ])
      )
    })

    test('refuses a hierarchy too large to read whole, so no cycle is missed', async () => {
      const tooMany = Array.from(
        { length: MAX_ORGANISATIONS_IN_HIERARCHY + 1 },
        () => ({ _id: newId() })
      )
      const tooLarge = {
        collection: () => ({
          find: () => ({ toArray: () => Promise.resolve(tooMany) })
        })
      }

      const failure = readHierarchy(tooLarge)

      await expect(failure).rejects.toThrow(
        `The organisation hierarchy has more than ${MAX_ORGANISATIONS_IN_HIERARCHY} organisations, so it can't be checked`
      )
      await expect(failure).rejects.toBeInstanceOf(HierarchyTooLargeError)
      await expect(failure).rejects.toMatchObject({
        name: 'HierarchyTooLargeError',
        code: 'ERR_HIERARCHY_TOO_LARGE'
      })
    })
  })

  describe('changing an organisation', () => {
    function change(organisation, changes) {
      return changeOrganisation(db, {
        id: organisation.id,
        revision: organisation.systemRevisionNumber,
        set: {},
        unset: [],
        userId: OTHER_ADMINISTRATOR_ID,
        now: CHANGED_AT,
        ...changes
      })
    }

    test('sets and removes fields, records who changed it and when, and moves it to the next revision', async () => {
      const department = await add('Example Department')
      const agency = await add('Example Agency', {
        abbreviatedName: 'EA',
        description: 'A made-up agency'
      })

      const result = await change(agency, {
        set: {
          name: 'Example Animal Agency',
          parentOrganisationId: department.id
        },
        unset: ['abbreviatedName']
      })

      expect(result).toEqual({
        outcome: revisionOutcomes.updated,
        organisation: {
          id: agency.id,
          name: 'Example Animal Agency',
          description: 'A made-up agency',
          parentOrganisationId: department.id,
          organisationTypeCode: 'EXECUTIVE_AGENCY',
          systemCreatedDateTime: ADDED_AT,
          systemUpdatedDateTime: CHANGED_AT,
          systemRevisionNumber: 2
        }
      })
      const stored = await storedDocument(agency.id)
      expect(stored.systemCreatedByUserId).toBe(ADMINISTRATOR_ID)
      expect(stored.systemUpdatedByUserId).toBe(OTHER_ADMINISTRATOR_ID)
    })

    test('saves nothing when someone else saved first', async () => {
      const agency = await add('Example Agency')
      await change(agency, { set: { name: 'First change' } })

      await expect(
        change(agency, { set: { name: 'Second change' } })
      ).resolves.toEqual({
        outcome: revisionOutcomes.revisionMismatch
      })
      expect((await storedDocument(agency.id)).name).toBe('First change')
    })

    test('says when there is no organisation to change', async () => {
      await expect(
        change(
          { id: UNKNOWN_ID, systemRevisionNumber: 1 },
          { set: { name: 'Example Agency' } }
        )
      ).resolves.toEqual({ outcome: revisionOutcomes.notFound })
    })

    test('does not rename one to another’s name, ignoring case, and throws the duplicate key error so a transaction is aborted', async () => {
      await add('Example Agency')
      const other = await add('Other Agency')

      const error = await change(other, {
        set: { name: 'EXAMPLE AGENCY' }
      }).catch((thrown) => thrown)

      expect(isDuplicateKeyOn(error, 'name')).toBe(true)
      expect((await storedDocument(other.id)).name).toBe('Other Agency')
    })

    test('changes it inside a transaction', async () => {
      const agency = await add('Example Agency')

      const result = await inTransaction(
        { client: testDatabase.client, transactionsSupported: true },
        (session) =>
          changeOrganisation(db, {
            id: agency.id,
            revision: 1,
            set: { name: 'Example Animal Agency' },
            unset: [],
            userId: OTHER_ADMINISTRATOR_ID,
            now: CHANGED_AT,
            session
          })
      )

      expect(result.outcome).toBe(revisionOutcomes.updated)
      expect((await storedDocument(agency.id)).name).toBe(
        'Example Animal Agency'
      )
    })

    test.each(['name', 'organisationTypeCode', 'colour'])(
      'refuses to remove %s',
      async (field) => {
        const agency = await add('Example Agency')

        await expect(change(agency, { unset: [field] })).rejects.toThrow(
          TypeError
        )
      }
    )

    test('refuses a field that is not text', async () => {
      const agency = await add('Example Agency')

      await expect(
        change(agency, { set: { name: { $ne: null } } })
      ).rejects.toThrow(TypeError)
    })

    test('passes on any other failure', async () => {
      const agency = await add('Example Agency')

      await expect(
        change(agency, { set: { name: 'N'.repeat(201) } })
      ).rejects.toThrow(MongoServerError)
    })

    test('gives back only the fields the API shows, even if the record holds another', async () => {
      const agency = await add('Example Agency')
      // As if the database's validator had been refused (BQ7), so a field
      // the record shouldn't hold could be saved
      await db.command({
        collMod: collectionNames.organisations,
        validationLevel: 'off'
      })

      try {
        await db
          .collection(collectionNames.organisations)
          .updateOne(
            { _id: new UUID(agency.id) },
            { $set: { internalNote: 'Never shown' } }
          )

        const { organisation } = await change(agency, {
          set: { name: 'Example Animal Agency' }
        })

        expect(organisation).not.toHaveProperty('internalNote')
        expect(organisation).not.toHaveProperty('systemUpdatedByUserId')
        expect(organisation.name).toBe('Example Animal Agency')
      } finally {
        await db.command({
          collMod: collectionNames.organisations,
          validationLevel: 'strict'
        })
      }
    })
  })
})
