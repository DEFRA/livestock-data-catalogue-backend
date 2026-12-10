import { LockManager } from 'mongo-locks'
import { MongoServerError } from 'mongodb'

import { connectToTestDatabase } from '#test/helpers/test-database.js'
import { catalogueCollections } from '#/database/catalogue-collections.js'
import { SET_UP_LOCK_RESOURCE, setUpDatabase } from '#/database/set-up.js'
import { newId } from '#/repositories/ids.js'

const QUICK_LOCK_WAIT = { attempts: 3, intervalMilliseconds: 10 }
const DOCUMENT_VALIDATION_FAILURE = 121

// Every index name in the data model, section 4, as it's written there, and
// the one B9 added for "recently updated" sorted by title with the
// case-insensitive collation
const expectedIndexNames = {
  dataAssets: [
    'idx_dataAssets_identifier',
    'idx_dataAssets_titleName',
    'idx_dataAssets_publicationStateCode_titleName',
    'idx_dataAssets_publicationStateCode_modificationDate',
    'idx_dataAssets_publicationStateCode_modificationDate_titleName',
    'idx_dataAssets_systemSearchWords',
    'idx_dataAssets_governanceAssignments_personId',
    'idx_dataAssets_relationships_targetResourceIdentifier'
  ],
  organisations: [
    'idx_organisations_name',
    'idx_organisations_parentOrganisationId'
  ],
  people: ['idx_people_entraObjectId'],
  deliveryGroups: ['idx_deliveryGroups_name'],
  dataServices: ['idx_dataServices_titleName'],
  informationAssets: ['idx_informationAssets_name'],
  keywords: ['idx_keywords_name'],
  organisationTypes: [
    'idx_organisationTypes_code',
    'idx_organisationTypes_name'
  ],
  dataAssetTypes: ['idx_dataAssetTypes_code', 'idx_dataAssetTypes_name'],
  domains: ['idx_domains_code', 'idx_domains_name'],
  dataAssetLifecycleStates: [
    'idx_dataAssetLifecycleStates_code',
    'idx_dataAssetLifecycleStates_name'
  ],
  publicationStates: [
    'idx_publicationStates_code',
    'idx_publicationStates_name'
  ],
  categories: ['idx_categories_code', 'idx_categories_name'],
  jurisdictions: ['idx_jurisdictions_code', 'idx_jurisdictions_name'],
  dataAssetGovernanceRoles: [
    'idx_dataAssetGovernanceRoles_code',
    'idx_dataAssetGovernanceRoles_name'
  ],
  distributionTypes: [
    'idx_distributionTypes_code',
    'idx_distributionTypes_name'
  ],
  accessMethods: ['idx_accessMethods_code', 'idx_accessMethods_name'],
  distributionFormats: [
    'idx_distributionFormats_code',
    'idx_distributionFormats_name'
  ],
  authenticationMethods: [
    'idx_authenticationMethods_code',
    'idx_authenticationMethods_name'
  ],
  licences: ['idx_licences_code', 'idx_licences_name'],
  dataAssetChanges: ['idx_dataAssetChanges_dataAssetId_systemCreatedDateTime'],
  identifierSequences: ['idx_identifierSequences_name'],
  databaseChanges: ['idx_databaseChanges_name']
}

const validatorRefusedEvent = {
  category: ['database'],
  type: ['change'],
  outcome: 'failure',
  reason: 'ERR_DATABASE_VALIDATOR_REFUSED'
}

function refused() {
  return new MongoServerError({
    message: 'not authorised to run this command',
    code: 13,
    codeName: 'Unauthorized'
  })
}

function silentLogger() {
  return { info: vi.fn(), warn: vi.fn(), error: vi.fn() }
}

async function newTestDatabase() {
  const testDatabase = await connectToTestDatabase()
  const locker = new LockManager(testDatabase.db.collection('mongo-locks'))
  await locker.ready
  return { ...testDatabase, locker }
}

// Everything set-up controls: each collection's options and indexes
async function databaseState(db) {
  const collections = await db
    .listCollections({ name: { $ne: 'mongo-locks' } })
    .toArray()

  return Promise.all(
    collections
      .sort((first, second) => first.name.localeCompare(second.name))
      .map(async ({ name, options }) => ({
        name,
        options,
        indexes: await db.collection(name).indexes()
      }))
  )
}

describe('#setUpDatabase', () => {
  describe('on a new database', () => {
    let testDatabase
    let setUpLogs

    beforeAll(async () => {
      testDatabase = await newTestDatabase()
      const logger = silentLogger()
      await setUpDatabase({
        db: testDatabase.db,
        locker: testDatabase.locker,
        logger
      })
      // Vitest clears mocks before each test, so keep what was logged
      setUpLogs = {
        info: logger.info.mock.calls.flat(),
        warn: logger.warn.mock.calls.flat()
      }
    })

    afterEach(() => {
      vi.restoreAllMocks()
    })

    afterAll(async () => {
      await testDatabase.drop()
    })

    test('creates the 7 core, 13 reference and 3 support collections', async () => {
      const names = (await testDatabase.db.listCollections().toArray())
        .map(({ name }) => name)
        .filter((name) => name !== 'mongo-locks')
        .sort()

      expect(names).toEqual(Object.keys(expectedIndexNames).sort())
      expect(names).toHaveLength(23)
    })

    test.each(
      catalogueCollections.map((collection) => [collection.name, collection])
    )(
      'gives %s its validator, refusing bad documents outright',
      async (name, { validator }) => {
        const [{ options }] = await testDatabase.db
          .listCollections({ name })
          .toArray()

        expect(options).toEqual({
          validator,
          validationLevel: 'strict',
          validationAction: 'error'
        })
      }
    )

    test.each(Object.entries(expectedIndexNames))(
      'gives %s every index the data model names',
      async (name, indexNames) => {
        const indexes = await testDatabase.db.collection(name).indexes()

        expect(indexes.map((index) => index.name).sort()).toEqual(
          ['_id_', ...indexNames].sort()
        )
      }
    )

    test('makes names unique ignoring case, with an English collation of strength 2', async () => {
      const indexes = await testDatabase.db.collection('keywords').indexes()
      const nameIndex = indexes.find(({ name }) => name === 'idx_keywords_name')

      expect(nameIndex).toMatchObject({
        key: { name: 1 },
        unique: true,
        collation: { locale: 'en', strength: 2 }
      })
    })

    test('orders "recently updated" newest first', async () => {
      const indexes = await testDatabase.db.collection('dataAssets').indexes()

      expect(
        indexes.find(
          ({ name }) =>
            name === 'idx_dataAssets_publicationStateCode_modificationDate'
        ).key
      ).toEqual({ publicationStateCode: 1, modificationDate: -1 })
    })

    test('orders "recently updated" newest first, then by title ignoring case', async () => {
      const indexes = await testDatabase.db.collection('dataAssets').indexes()

      expect(
        indexes.find(
          ({ name }) =>
            name ===
            'idx_dataAssets_publicationStateCode_modificationDate_titleName'
        )
      ).toMatchObject({
        key: { publicationStateCode: 1, modificationDate: -1, titleName: 1 },
        collation: { locale: 'en', strength: 2 }
      })
    })

    test('reads which collections exist from the primary, so a secondary that is behind cannot hide one', async () => {
      const listCollections = vi.spyOn(testDatabase.db, 'listCollections')

      await setUpDatabase({
        db: testDatabase.db,
        locker: testDatabase.locker,
        logger: silentLogger()
      })

      expect(listCollections).toHaveBeenCalledWith(
        {},
        expect.objectContaining({ readPreference: 'primary' })
      )
    })

    test('logs each one-off change it applies, and that the database is set up, with no warnings', () => {
      expect(setUpLogs.info).toEqual([
        expect.stringMatching(
          /^Applied the one-off data change 2026-12-remove-replaced-categories in \d+ ms$/
        ),
        'Added the starting records: 3 organisations, 1 deliveryGroups, 1 dataServices, 2 informationAssets, 21 keywords, 1 dataAssets',
        expect.stringMatching(
          /^Applied the one-off data change 2026-12-add-starting-records in \d+ ms$/
        ),
        'Database set up'
      ])
      expect(setUpLogs.warn).toEqual([])
    })

    test('records each one-off change once', async () => {
      const recorded = await testDatabase.db
        .collection('databaseChanges')
        .find({}, { projection: { _id: 0, appliedDateTime: 0 } })
        .toArray()

      expect(recorded).toEqual([
        { name: '2026-12-remove-replaced-categories' },
        { name: '2026-12-add-starting-records' }
      ])
    })

    test('changes nothing when it runs a second time', async () => {
      const before = await databaseState(testDatabase.db)
      const collMod = vi.spyOn(testDatabase.db, 'command')
      const createCollection = vi.spyOn(testDatabase.db, 'createCollection')

      await setUpDatabase({
        db: testDatabase.db,
        locker: testDatabase.locker,
        logger: silentLogger()
      })

      expect(await databaseState(testDatabase.db)).toEqual(before)
      expect(collMod).not.toHaveBeenCalled()
      expect(createCollection).not.toHaveBeenCalled()
    })

    test('puts back a validator that differs from the one in code', async () => {
      await testDatabase.db.command({
        collMod: 'keywords',
        validator: { $jsonSchema: { bsonType: 'object' } }
      })

      await setUpDatabase({
        db: testDatabase.db,
        locker: testDatabase.locker,
        logger: silentLogger()
      })

      const [{ options }] = await testDatabase.db
        .listCollections({ name: 'keywords' })
        .toArray()
      expect(options.validator).toEqual(
        catalogueCollections.find(({ name }) => name === 'keywords').validator
      )
    })
    test('LDATSPR-69: updates the data services validator of an existing database, so an endpoint is no longer needed', async () => {
      const current = catalogueCollections.find(
        ({ name }) => name === 'dataServices'
      ).validator
      const endpointNeeded = {
        $jsonSchema: {
          ...current.$jsonSchema,
          required: [...current.$jsonSchema.required, 'endpointReference']
        }
      }
      await testDatabase.db.command({
        collMod: 'dataServices',
        validator: endpointNeeded
      })
      const withNoEndpoint = {
        _id: newId(),
        titleName: 'Example service with no endpoint',
        systemCreatedDateTime: new Date('2026-12-01T08:00:00.000Z'),
        systemCreatedByUserId: 'system',
        systemUpdatedDateTime: new Date('2026-12-01T08:00:00.000Z'),
        systemUpdatedByUserId: 'system',
        systemRevisionNumber: 1
      }
      await expect(
        testDatabase.db.collection('dataServices').insertOne(withNoEndpoint)
      ).rejects.toMatchObject({ code: DOCUMENT_VALIDATION_FAILURE })

      await setUpDatabase({
        db: testDatabase.db,
        locker: testDatabase.locker,
        logger: silentLogger()
      })

      await expect(
        testDatabase.db.collection('dataServices').insertOne(withNoEndpoint)
      ).resolves.toMatchObject({ acknowledged: true })
      await testDatabase.db.collection('dataServices').deleteMany({})
    })
  })

  describe('one-off data changes (ADR 0008)', () => {
    let testDatabase

    beforeEach(async () => {
      testDatabase = await newTestDatabase()
    })

    afterEach(async () => {
      vi.restoreAllMocks()
      await testDatabase.drop()
    })

    function setUp(oneOffChanges, logger = silentLogger()) {
      return setUpDatabase({
        db: testDatabase.db,
        locker: testDatabase.locker,
        logger,
        oneOffChanges
      })
    }

    test('applies them under the set-up lock, after the reference values and the identifier sequence are seeded', async () => {
      let seen
      const lock = vi.spyOn(testDatabase.locker, 'lock')
      const example = {
        name: '2026-01-example',
        run: async ({ db }) => {
          seen = {
            lockTaken: lock.mock.calls.length,
            lockHeld: await db
              .collection('mongo-locks')
              .countDocuments({ action: SET_UP_LOCK_RESOURCE }),
            categories: await db.collection('categories').countDocuments(),
            sequence: await db
              .collection('identifierSequences')
              .countDocuments()
          }
        }
      }

      await setUp([example])

      expect(seen.lockTaken).toBe(1)
      expect(seen.lockHeld).toBe(1)
      expect(seen.categories).toBeGreaterThan(0)
      expect(seen.sequence).toBe(1)
    })

    test('when MongoDB refuses to update a validator the starting records need (BQ7), skips them, records only the category removal, still starts, and applies them on the next start without the refusal', async () => {
      await setUp([])
      const validatorOf = (name) =>
        catalogueCollections.find((collection) => collection.name === name)
          .validator.$jsonSchema
      const oldDataServices = {
        $jsonSchema: {
          ...validatorOf('dataServices'),
          required: [
            ...validatorOf('dataServices').required,
            'endpointReference'
          ]
        }
      }
      const changes = validatorOf('dataAssetChanges')
      const oldChanges = {
        $jsonSchema: {
          ...changes,
          properties: {
            ...changes.properties,
            madeByRoleCode: {
              bsonType: 'string',
              enum: ['CATALOGUE_ADMINISTRATOR', 'DATA_STEWARD']
            }
          }
        }
      }
      await testDatabase.db.command({
        collMod: 'dataServices',
        validator: oldDataServices
      })
      await testDatabase.db.command({
        collMod: 'dataAssetChanges',
        validator: oldChanges
      })
      const command = testDatabase.db.command.bind(testDatabase.db)
      vi.spyOn(testDatabase.db, 'command').mockImplementation((document) =>
        document.collMod ? Promise.reject(refused()) : command(document)
      )
      const logger = silentLogger()

      await setUp(undefined, logger)

      const recordedNames = async () =>
        (await testDatabase.db.collection('databaseChanges').find().toArray())
          .map(({ name }) => name)
          .sort()
      expect(await recordedNames()).toEqual([
        '2026-12-remove-replaced-categories'
      ])
      expect(
        await testDatabase.db.collection('dataServices').countDocuments()
      ).toBe(0)
      expect(logger.warn).toHaveBeenCalledWith(
        'Skipped the one-off data change 2026-12-add-starting-records: MongoDB refused to update the validators of dataServices, dataAssetChanges, so it will be tried again on a later start'
      )
      expect(logger.info).toHaveBeenCalledWith('Database set up')

      vi.restoreAllMocks()
      await setUp(undefined)

      expect(await recordedNames()).toEqual([
        '2026-12-add-starting-records',
        '2026-12-remove-replaced-categories'
      ])
      expect(
        await testDatabase.db.collection('dataServices').countDocuments()
      ).toBe(1)
      expect(
        await testDatabase.db.collection('dataAssets').countDocuments()
      ).toBe(1)
    })

    test('a failing change stops set-up with its error, is not recorded, frees the lock and does not log that the database is set up', async () => {
      const failure = new Error('Example failure')
      const logger = silentLogger()

      await expect(
        setUp(
          [
            { name: '2026-01-failing', run: vi.fn().mockRejectedValue(failure) }
          ],
          logger
        )
      ).rejects.toBe(failure)

      expect(
        await testDatabase.db.collection('databaseChanges').countDocuments()
      ).toBe(0)
      expect(
        await testDatabase.db
          .collection('mongo-locks')
          .countDocuments({ action: SET_UP_LOCK_RESOURCE })
      ).toBe(0)
      expect(logger.info).not.toHaveBeenCalledWith('Database set up')
    })

    test('starting twice with the service’s own changes adds nothing the second time', async () => {
      await setUpDatabase({
        db: testDatabase.db,
        locker: testDatabase.locker,
        logger: silentLogger()
      })
      const counts = async () =>
        Object.fromEntries(
          await Promise.all(
            [
              'organisations',
              'deliveryGroups',
              'dataServices',
              'informationAssets',
              'keywords',
              'dataAssets',
              'dataAssetChanges',
              'databaseChanges'
            ].map(async (name) => [
              name,
              await testDatabase.db.collection(name).countDocuments()
            ])
          )
        )
      const first = await counts()
      const logger = silentLogger()

      await setUpDatabase({
        db: testDatabase.db,
        locker: testDatabase.locker,
        logger
      })

      expect(await counts()).toEqual(first)
      expect(first).toEqual({
        organisations: 3,
        deliveryGroups: 1,
        dataServices: 1,
        informationAssets: 2,
        keywords: 21,
        dataAssets: 1,
        dataAssetChanges: 1,
        databaseChanges: 2
      })
      expect(logger.info.mock.calls.flat()).toEqual(['Database set up'])
    })

    test('a data asset deleted by a user is not added back on the next start', async () => {
      await setUpDatabase({
        db: testDatabase.db,
        locker: testDatabase.locker,
        logger: silentLogger()
      })
      const { _id } = await testDatabase.db.collection('dataAssets').findOne({})
      await testDatabase.db.collection('dataAssets').deleteOne({ _id })
      await testDatabase.db
        .collection('dataAssetChanges')
        .deleteMany({ dataAssetId: _id })

      await setUpDatabase({
        db: testDatabase.db,
        locker: testDatabase.locker,
        logger: silentLogger()
      })

      expect(
        await testDatabase.db.collection('dataAssets').countDocuments()
      ).toBe(0)
    })
  })

  describe('the set-up lock', () => {
    let testDatabase

    beforeEach(async () => {
      testDatabase = await newTestDatabase()
    })

    afterEach(async () => {
      vi.restoreAllMocks()
      await testDatabase.drop()
    })

    test('takes the lock to set up, and frees it afterwards', async () => {
      const lock = vi.spyOn(testDatabase.locker, 'lock')

      await setUpDatabase({
        db: testDatabase.db,
        locker: testDatabase.locker,
        logger: silentLogger()
      })

      expect(lock).toHaveBeenCalledWith(SET_UP_LOCK_RESOURCE)
      expect(
        await testDatabase.db
          .collection('mongo-locks')
          .countDocuments({ action: SET_UP_LOCK_RESOURCE })
      ).toBe(0)
    })

    test('waits while another instance sets up, then sets up itself', async () => {
      const otherInstance = await testDatabase.locker.lock(SET_UP_LOCK_RESOURCE)
      setTimeout(() => otherInstance.free(), 30)

      await setUpDatabase({
        db: testDatabase.db,
        locker: testDatabase.locker,
        logger: silentLogger(),
        lockWait: { attempts: 50, intervalMilliseconds: 10 }
      })

      expect(await testDatabase.db.listCollections().toArray()).toHaveLength(24)
    })

    test('stops start-up, changing nothing, when another instance keeps the lock', async () => {
      const otherInstance = await testDatabase.locker.lock(SET_UP_LOCK_RESOURCE)

      await expect(
        setUpDatabase({
          db: testDatabase.db,
          locker: testDatabase.locker,
          logger: silentLogger(),
          lockWait: QUICK_LOCK_WAIT
        })
      ).rejects.toThrow(
        'Could not take the database set-up lock: another instance is still setting up the database'
      )
      expect(
        (await testDatabase.db.listCollections().toArray()).map(
          ({ name }) => name
        )
      ).toEqual(['mongo-locks'])
      await otherInstance.free()
    })

    test('frees the lock when set-up fails, so a restart can try again', async () => {
      vi.spyOn(testDatabase.db, 'listCollections').mockImplementation(() => {
        throw new Error('database unavailable')
      })

      await expect(
        setUpDatabase({
          db: testDatabase.db,
          locker: testDatabase.locker,
          logger: silentLogger(),
          lockWait: QUICK_LOCK_WAIT
        })
      ).rejects.toThrow('database unavailable')

      const lock = await testDatabase.locker.lock(SET_UP_LOCK_RESOURCE)
      expect(lock).not.toBeNull()
      await lock.free()
    })
  })

  describe('when the lock cannot be freed', () => {
    let testDatabase

    beforeEach(async () => {
      testDatabase = await newTestDatabase()
    })

    afterEach(async () => {
      vi.restoreAllMocks()
      await testDatabase.drop()
    })

    test('still reports why set-up failed, and logs a warning that the lock will expire', async () => {
      const logger = silentLogger()
      vi.spyOn(testDatabase.locker, 'lock').mockResolvedValue({
        free: () => Promise.reject(new Error('connection lost'))
      })
      vi.spyOn(testDatabase.db, 'listCollections').mockImplementation(() => {
        throw new Error('database unavailable')
      })

      await expect(
        setUpDatabase({
          db: testDatabase.db,
          locker: testDatabase.locker,
          logger
        })
      ).rejects.toThrow('database unavailable')
      expect(logger.warn).toHaveBeenCalledWith(
        { error: expect.objectContaining({ type: 'Error' }) },
        'Could not free the database set-up lock: it expires within 2 minutes'
      )
    })
  })

  describe('when MongoDB refuses to set validators (BQ7)', () => {
    let testDatabase
    let logger

    beforeEach(async () => {
      testDatabase = await newTestDatabase()
      logger = silentLogger()
    })

    afterEach(async () => {
      vi.restoreAllMocks()
      await testDatabase.drop()
    })

    test('creates each collection without its validator, with its indexes, and logs one warning naming them', async () => {
      const createCollection = testDatabase.db.createCollection.bind(
        testDatabase.db
      )
      vi.spyOn(testDatabase.db, 'createCollection').mockImplementation(
        (name, options) =>
          options?.validator
            ? Promise.reject(refused())
            : createCollection(name, options)
      )

      await setUpDatabase({
        db: testDatabase.db,
        locker: testDatabase.locker,
        logger,
        oneOffChanges: []
      })

      const collections = await testDatabase.db
        .listCollections({ name: { $ne: 'mongo-locks' } })
        .toArray()
      expect(collections).toHaveLength(23)
      expect(collections.every(({ options }) => !options.validator)).toBe(true)
      expect(
        (await testDatabase.db.collection('dataAssets').indexes()).map(
          ({ name }) => name
        )
      ).toContain('idx_dataAssets_titleName')
      expect(logger.warn).toHaveBeenCalledTimes(1)
      const [fields, message] = logger.warn.mock.calls[0]
      expect(fields).toEqual({ event: validatorRefusedEvent })
      expect(message).toMatch(
        /^MongoDB refused to set these collections' validators, so the API's validation is their only check until the permission is granted: /
      )
      expect(message).toContain('dataAssets (created without its validator)')
      expect(message).toContain(
        'identifierSequences (created without its validator)'
      )
    })

    test('keeps the validator a collection already has when collMod is refused, and logs one warning naming it', async () => {
      const oldValidator = { $jsonSchema: { bsonType: 'object' } }
      await testDatabase.db.createCollection('keywords', {
        validator: oldValidator
      })
      const command = testDatabase.db.command.bind(testDatabase.db)
      vi.spyOn(testDatabase.db, 'command').mockImplementation((document) =>
        document.collMod ? Promise.reject(refused()) : command(document)
      )

      await setUpDatabase({
        db: testDatabase.db,
        locker: testDatabase.locker,
        logger,
        oneOffChanges: []
      })

      const [{ options }] = await testDatabase.db
        .listCollections({ name: 'keywords' })
        .toArray()
      expect(options.validator).toEqual(oldValidator)
      expect(logger.warn).toHaveBeenCalledTimes(1)
      expect(logger.warn).toHaveBeenCalledWith(
        { event: validatorRefusedEvent },
        "MongoDB refused to set these collections' validators, so the API's validation is their only check until the permission is granted: keywords (kept its existing validator)"
      )
    })

    test('says a collection created without its validator still has none on the next start, when collMod is refused too', async () => {
      const createCollection = testDatabase.db.createCollection.bind(
        testDatabase.db
      )
      const command = testDatabase.db.command.bind(testDatabase.db)
      vi.spyOn(testDatabase.db, 'createCollection').mockImplementation(
        (name, options) =>
          options?.validator
            ? Promise.reject(refused())
            : createCollection(name, options)
      )
      vi.spyOn(testDatabase.db, 'command').mockImplementation((document) =>
        document.collMod ? Promise.reject(refused()) : command(document)
      )
      await setUpDatabase({
        db: testDatabase.db,
        locker: testDatabase.locker,
        logger: silentLogger(),
        oneOffChanges: []
      })

      await setUpDatabase({
        db: testDatabase.db,
        locker: testDatabase.locker,
        logger,
        oneOffChanges: []
      })

      const [, message] = logger.warn.mock.calls[0]
      expect(message).toContain('keywords (still has no validator)')
      expect(message).not.toContain('kept its existing validator')
    })

    test('stops start-up when creating a collection fails for any other reason', async () => {
      vi.spyOn(testDatabase.db, 'createCollection').mockRejectedValue(
        new MongoServerError({ message: 'bad value', code: 2 })
      )

      await expect(
        setUpDatabase({
          db: testDatabase.db,
          locker: testDatabase.locker,
          logger
        })
      ).rejects.toThrow('bad value')
    })

    test('stops start-up when collMod fails for any other reason', async () => {
      await testDatabase.db.createCollection('keywords')
      const command = testDatabase.db.command.bind(testDatabase.db)
      vi.spyOn(testDatabase.db, 'command').mockImplementation((document) =>
        document.collMod
          ? Promise.reject(
              new MongoServerError({ message: 'bad value', code: 2 })
            )
          : command(document)
      )

      await expect(
        setUpDatabase({
          db: testDatabase.db,
          locker: testDatabase.locker,
          logger
        })
      ).rejects.toThrow('bad value')
    })
  })
})
