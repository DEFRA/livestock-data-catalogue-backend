import { LockManager } from 'mongo-locks'
import { Collection, MongoServerError } from 'mongodb'

import {
  addStartingRecords,
  addStartingRecordsChange
} from '#/database/changes/add-starting-records.js'
import { setUpDatabase } from '#/database/set-up.js'
import { startingRecords } from '#/database/starting-records.js'
import { LAST_IDENTIFIER_POSITION } from '#/domain/identifiers.js'
import { idFromText, newId } from '#/repositories/ids.js'
import { connectToTestDatabase } from '#test/helpers/test-database.js'

const NOW = new Date('2026-12-10T09:00:00.000Z')
const LATER = new Date('2026-12-11T09:00:00.000Z')
const USER_ID = 'eeeeeeee-5555-4555-8555-555555555555'

// Made-up records of every kind, in the shape of the real ones
const madeUp = Object.freeze({
  organisations: [
    {
      name: 'Example Parent Agency',
      abbreviatedName: 'EPA',
      websiteReference: 'https://www.example.gov.uk/parent',
      organisationTypeCode: 'GOVERNMENT_DEPARTMENT'
    },
    {
      name: 'Example Child Body',
      abbreviatedName: 'ECB',
      organisationTypeCode: 'ARMS_LENGTH_BODY',
      parentName: 'Example Parent Agency'
    }
  ],
  deliveryGroups: [
    { name: 'Example Delivery Group', organisationName: 'Example Child Body' }
  ],
  dataServices: [
    { titleName: 'Example Service', description: 'A made-up service' }
  ],
  informationAssets: [
    {
      name: 'Example Information Asset',
      securityClassificationCode: 'OFFICIAL',
      retentionPeriodDescription: 'Kept for 5 years'
    }
  ],
  keywords: [
    { name: 'Example Keyword', languageCode: 'en' },
    { name: 'gwlad', languageCode: 'cy' }
  ],
  dataAssets: [
    {
      titleName: 'Example Starting Data Asset',
      description: 'A made-up data asset',
      organisationName: 'Example Child Body',
      accessRightsDescription: 'Made-up access rights',
      provenanceDescription: 'Made-up provenance',
      spatialCoverageDescription: 'Made-up region',
      deliveryGroupName: 'Example Delivery Group',
      dataAssetTypeCode: 'MASTER_DATA',
      domainCode: 'ANIMAL',
      lifecycleStateCode: 'ACTIVE',
      updateFrequencyCode: 'DAILY',
      categoryCodes: ['BOVINE', 'OVINE'],
      keywordNames: ['Example Keyword', 'gwlad'],
      jurisdictionCodes: ['GB-GBN'],
      informationAssetName: 'Example Information Asset',
      validFromDate: '2026-12-11',
      custodians: [
        {
          organisationName: 'Example Child Body',
          effectiveFromDate: '2026-12-12'
        }
      ],
      distributions: [
        {
          name: 'Example API',
          description: 'A made-up distribution',
          distributionTypeCode: 'API',
          accessMethodCode: 'REST_API',
          distributionFormatCode: 'JSON',
          dataServiceName: 'Example Service'
        }
      ]
    }
  ]
})

function logger() {
  return { info: vi.fn(), warn: vi.fn() }
}

describe('#the one-off change 2026-12-add-starting-records', () => {
  let testDatabase
  let db

  beforeAll(async () => {
    testDatabase = await connectToTestDatabase()
    db = testDatabase.db
    await setUpDatabase({
      db,
      locker: new LockManager(db.collection('mongo-locks')),
      logger: logger(),
      oneOffChanges: []
    })
  })

  // Each test starts with the seeded reference lists and an empty
  // catalogue, with the first identifier still to come
  beforeEach(async () => {
    await Promise.all(
      [
        'organisations',
        'deliveryGroups',
        'dataServices',
        'informationAssets',
        'keywords',
        'dataAssets',
        'dataAssetChanges'
      ].map((name) => db.collection(name).deleteMany({}))
    )
    await db
      .collection('identifierSequences')
      .updateOne({}, { $set: { lastIssuedNumber: -1 } })
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  afterAll(async () => {
    await testDatabase.drop()
  })

  const change = addStartingRecordsChange(madeUp)

  function run({ log = logger(), now = NOW, records = change } = {}) {
    return records.run({ db, logger: log, now })
  }

  function all(collectionName) {
    return db.collection(collectionName).find({}).toArray()
  }

  async function named(collectionName, field, name) {
    return db
      .collection(collectionName)
      .findOne({ [field]: name }, { collation: { locale: 'en', strength: 2 } })
  }

  async function counts() {
    return Object.fromEntries(
      await Promise.all(
        [
          'organisations',
          'deliveryGroups',
          'dataServices',
          'informationAssets',
          'keywords',
          'dataAssets',
          'dataAssetChanges'
        ].map(async (name) => [name, (await all(name)).length])
      )
    )
  }

  test('is named as the one-off change that adds the starting records', () => {
    expect(addStartingRecords.name).toBe('2026-12-add-starting-records')
    expect(change.name).toBe('2026-12-add-starting-records')
  })

  describe('adds each record that is missing', () => {
    test('organisations, parent first, created by the system at revision 1, linked by internal ID to their parent', async () => {
      const log = logger()

      await run({ log })

      const parent = await named(
        'organisations',
        'name',
        'Example Parent Agency'
      )
      const child = await named('organisations', 'name', 'Example Child Body')
      expect(parent).toEqual({
        _id: expect.anything(),
        name: 'Example Parent Agency',
        abbreviatedName: 'EPA',
        websiteReference: 'https://www.example.gov.uk/parent',
        organisationTypeCode: 'GOVERNMENT_DEPARTMENT',
        systemCreatedDateTime: NOW,
        systemCreatedByUserId: 'system',
        systemUpdatedDateTime: NOW,
        systemUpdatedByUserId: 'system',
        systemRevisionNumber: 1
      })
      expect(child.parentOrganisationId).toEqual(parent._id)
      expect(child).not.toHaveProperty('websiteReference')
      expect(log.info).toHaveBeenCalledWith(
        'Added the starting records: 2 organisations, 1 deliveryGroups, 1 dataServices, 1 informationAssets, 2 keywords, 1 dataAssets'
      )
    })

    test('a delivery group, data service with no endpoint, information asset and keywords', async () => {
      await run()

      const child = await named('organisations', 'name', 'Example Child Body')
      expect(await all('deliveryGroups')).toEqual([
        expect.objectContaining({
          name: 'Example Delivery Group',
          organisationId: child._id,
          systemCreatedByUserId: 'system',
          systemRevisionNumber: 1
        })
      ])
      const [service] = await all('dataServices')
      expect(service).toMatchObject({
        titleName: 'Example Service',
        description: 'A made-up service',
        systemCreatedByUserId: 'system',
        systemRevisionNumber: 1
      })
      expect(service).not.toHaveProperty('endpointReference')
      expect(await all('informationAssets')).toEqual([
        expect.objectContaining({
          name: 'Example Information Asset',
          securityClassificationCode: 'OFFICIAL',
          retentionPeriodDescription: 'Kept for 5 years',
          systemCreatedByUserId: 'system'
        })
      ])
      const keywords = await all('keywords')
      expect(
        keywords.map(({ name, languageCode, systemCreatedByUserId }) => [
          name,
          languageCode,
          systemCreatedByUserId
        ])
      ).toEqual(
        expect.arrayContaining([
          ['Example Keyword', 'en', 'system'],
          ['gwlad', 'cy', 'system']
        ])
      )
    })

    test('a Draft data asset with the next identifier, no governance, its links, defaults, search words and one CREATED entry made by SYSTEM', async () => {
      await run()

      const child = await named('organisations', 'name', 'Example Child Body')
      const group = (await all('deliveryGroups'))[0]
      const [service] = await all('dataServices')
      const keyword = await named('keywords', 'name', 'Example Keyword')
      const welsh = await named('keywords', 'name', 'gwlad')
      const information = (await all('informationAssets'))[0]
      const [dataAsset] = await all('dataAssets')
      expect(dataAsset).toEqual({
        _id: expect.anything(),
        identifier: 'DA11111',
        titleName: 'Example Starting Data Asset',
        description: 'A made-up data asset',
        organisationId: child._id,
        publicationStateCode: 'DRAFT',
        accessRightsDescription: 'Made-up access rights',
        provenanceDescription: 'Made-up provenance',
        spatialCoverageDescription: 'Made-up region',
        deliveryGroupId: group._id,
        informationAssetId: information._id,
        validFromDate: new Date('2026-12-11T00:00:00.000Z'),
        custodians: [
          {
            _id: expect.anything(),
            organisationId: child._id,
            effectiveFromDate: new Date('2026-12-12T00:00:00.000Z')
          }
        ],
        dataAssetTypeCode: 'MASTER_DATA',
        domainCode: 'ANIMAL',
        lifecycleStateCode: 'ACTIVE',
        updateFrequencyCode: 'DAILY',
        categoryCodes: ['BOVINE', 'OVINE'],
        keywordIds: [keyword._id, welsh._id],
        jurisdictionCodes: ['GB-GBN'],
        distributions: [
          {
            _id: expect.anything(),
            name: 'Example API',
            description: 'A made-up distribution',
            distributionTypeCode: 'API',
            accessMethodCode: 'REST_API',
            distributionFormatCode: 'JSON',
            dataServiceId: service._id
          }
        ],
        metadataDate: new Date('2026-12-10T00:00:00.000Z'),
        reviewFrequencyMonthQuantity: 12,
        governanceAssignments: [],
        systemCreatedDateTime: NOW,
        systemCreatedByUserId: 'system',
        systemUpdatedDateTime: NOW,
        systemUpdatedByUserId: 'system',
        systemRevisionNumber: 1,
        systemSearchWords: expect.arrayContaining([
          'example',
          'starting',
          'made',
          'gwlad'
        ]),
        systemSearchTitleWords: ['example', 'starting', 'data', 'asset'],
        systemSearchKeywordWords: ['example', 'keyword', 'gwlad']
      })
      expect(await all('dataAssetChanges')).toEqual([
        {
          _id: expect.anything(),
          dataAssetId: dataAsset._id,
          changeTypeCode: 'CREATED',
          madeByRoleCode: 'SYSTEM',
          attributeChanges: [
            {
              attributeName: 'titleName',
              previousValue: null,
              newValue: 'Example Starting Data Asset'
            },
            {
              attributeName: 'description',
              previousValue: null,
              newValue: 'A made-up data asset'
            },
            {
              attributeName: 'organisation',
              previousValue: null,
              newValue: child._id
            }
          ],
          itemChanges: [],
          systemCreatedDateTime: NOW,
          systemCreatedByUserId: 'system'
        }
      ])
    })

    test('the Metadata Date is today in London, not in UTC', async () => {
      await run({ now: new Date('2026-07-01T23:30:00.000Z') })

      const [dataAsset] = await all('dataAssets')
      expect(dataAsset.metadataDate).toEqual(
        new Date('2026-07-02T00:00:00.000Z')
      )
    })
  })

  describe('never changes a record that exists, and links to it', () => {
    test('an organisation, delivery group, data service and keyword with the same name in a different case are kept unchanged, and linked to', async () => {
      const existing = {
        organisations: {
          _id: newId(),
          name: 'EXAMPLE PARENT AGENCY',
          organisationTypeCode: 'EXECUTIVE_AGENCY',
          systemCreatedDateTime: NOW,
          systemCreatedByUserId: USER_ID,
          systemUpdatedDateTime: NOW,
          systemUpdatedByUserId: USER_ID,
          systemRevisionNumber: 3
        },
        keywords: {
          _id: newId(),
          name: 'example KEYWORD',
          languageCode: 'cy',
          systemCreatedDateTime: NOW,
          systemCreatedByUserId: USER_ID
        },
        dataServices: {
          _id: newId(),
          titleName: 'EXAMPLE SERVICE',
          endpointReference: 'https://api.example.gov.uk/own',
          systemCreatedDateTime: NOW,
          systemCreatedByUserId: USER_ID,
          systemUpdatedDateTime: NOW,
          systemUpdatedByUserId: USER_ID,
          systemRevisionNumber: 2
        }
      }
      for (const [collectionName, document] of Object.entries(existing)) {
        await db.collection(collectionName).insertOne(document)
      }

      await run()

      for (const [collectionName, document] of Object.entries(existing)) {
        const documents = await all(collectionName)
        expect(documents).toContainEqual(document)
      }
      expect(await all('organisations')).toHaveLength(2)
      expect(await all('dataServices')).toHaveLength(1)
      expect(await all('informationAssets')).toHaveLength(1)
      expect(await all('keywords')).toHaveLength(2)
      const child = await named('organisations', 'name', 'Example Child Body')
      expect(child.parentOrganisationId).toEqual(existing.organisations._id)
      const [dataAsset] = await all('dataAssets')
      expect(dataAsset.keywordIds[0]).toEqual(existing.keywords._id)
      expect(dataAsset.distributions[0].dataServiceId).toEqual(
        existing.dataServices._id
      )
    })

    // The starting record's classification and retention period decide how
    // the data is handled, so only a record with the same ones is linked to
    function userAddedInformationAsset(values) {
      return {
        _id: newId(),
        name: 'example INFORMATION asset',
        securityClassificationCode: 'OFFICIAL',
        retentionPeriodDescription: 'Kept for 5 years',
        ...values,
        systemCreatedDateTime: NOW,
        systemCreatedByUserId: USER_ID,
        systemUpdatedDateTime: NOW,
        systemUpdatedByUserId: USER_ID,
        systemRevisionNumber: 2
      }
    }

    test('an information asset a user added, with the same name in a different case and the same classification and retention period, is kept unchanged, the data asset links to it, and the log warns', async () => {
      const added = userAddedInformationAsset()
      await db.collection('informationAssets').insertOne(added)
      const log = logger()

      await run({ log })

      expect(await all('informationAssets')).toEqual([added])
      const [dataAsset] = await all('dataAssets')
      expect(dataAsset.informationAssetId).toEqual(added._id)
      expect(log.warn).toHaveBeenCalledWith(
        'The existing information asset "Example Information Asset" was added by a user, not seeded: linking to it'
      )
    })

    test.each([
      ['classification', { securityClassificationCode: 'SECRET' }],
      ['retention period', { retentionPeriodDescription: 'Kept for 1 year' }]
    ])(
      'an information asset a user added with the same name and a different %s is kept unchanged and not linked to, the log warns without saying who added it or its values, and the data asset is still added',
      async (_difference, values) => {
        const added = userAddedInformationAsset(values)
        await db.collection('informationAssets').insertOne(added)
        const log = logger()

        await run({ log })

        expect(await all('informationAssets')).toEqual([added])
        const [dataAsset] = await all('dataAssets')
        expect(dataAsset).not.toHaveProperty('informationAssetId')
        expect(dataAsset.validFromDate).toEqual(
          new Date('2026-12-11T00:00:00.000Z')
        )
        expect(dataAsset.custodians).toHaveLength(1)
        expect(log.warn).toHaveBeenCalledTimes(1)
        expect(log.warn).toHaveBeenCalledWith(
          'The existing information asset "Example Information Asset" has a different security classification or retention period from the starting record: the starting data asset is not linked to it'
        )
        const logged = JSON.stringify([
          log.info.mock.calls,
          log.warn.mock.calls
        ])
        expect(logged).not.toContain(USER_ID)
        expect(logged).not.toContain('SECRET')
        expect(logged).not.toContain('Kept for 1 year')
      }
    )

    test('a delivery group a user added is kept, and the data asset links to it', async () => {
      const child = {
        _id: newId(),
        name: 'Example Child Body',
        organisationTypeCode: 'ARMS_LENGTH_BODY',
        systemCreatedDateTime: NOW,
        systemCreatedByUserId: USER_ID,
        systemUpdatedDateTime: NOW,
        systemUpdatedByUserId: USER_ID,
        systemRevisionNumber: 1
      }
      const group = {
        _id: newId(),
        name: 'example delivery group',
        organisationId: child._id,
        systemCreatedDateTime: NOW,
        systemCreatedByUserId: USER_ID,
        systemUpdatedDateTime: NOW,
        systemUpdatedByUserId: USER_ID,
        systemRevisionNumber: 1
      }
      await db.collection('organisations').insertOne(child)
      await db.collection('deliveryGroups').insertOne(group)

      await run()

      expect(await all('deliveryGroups')).toEqual([group])
      const [dataAsset] = await all('dataAssets')
      expect(dataAsset.deliveryGroupId).toEqual(group._id)
      expect(dataAsset.organisationId).toEqual(child._id)
    })

    test('a data asset with the same title, in any case and any state, is left as it is, and no identifier is used', async () => {
      const existing = {
        _id: newId(),
        identifier: 'DA11111',
        titleName: 'EXAMPLE STARTING DATA ASSET',
        description: 'Added by a user',
        organisationId: newId(),
        publicationStateCode: 'PUBLISHED',
        systemCreatedDateTime: NOW,
        systemCreatedByUserId: USER_ID,
        systemUpdatedDateTime: NOW,
        systemUpdatedByUserId: USER_ID,
        systemRevisionNumber: 4,
        systemSearchWords: [],
        systemSearchTitleWords: [],
        systemSearchKeywordWords: []
      }
      await db.collection('dataAssets').insertOne(existing)
      await db
        .collection('identifierSequences')
        .updateOne({}, { $set: { lastIssuedNumber: 0 } })

      await run()

      expect(await all('dataAssets')).toEqual([existing])
      expect(await all('dataAssetChanges')).toEqual([])
      const sequence = await db.collection('identifierSequences').findOne({})
      expect(sequence.lastIssuedNumber).toBe(0)
    })
  })

  describe('running again', () => {
    test('adds nothing and uses no identifier, and says at info that each record already exists, with no warning', async () => {
      await run()
      const first = await counts()
      const firstDocuments = await all('dataAssets')
      const log = logger()

      await run({ log, now: LATER })

      expect(await counts()).toEqual(first)
      expect(await all('dataAssets')).toEqual(firstDocuments)
      const sequence = await db.collection('identifierSequences').findOne({})
      expect(sequence.lastIssuedNumber).toBe(0)
      expect(log.info.mock.calls.flat().sort()).toEqual([
        'The starting data asset "Example Starting Data Asset" already exists: skipped',
        'The starting data service "Example Service" already exists: linking to it',
        'The starting delivery group "Example Delivery Group" already exists: linking to it',
        'The starting information asset "Example Information Asset" already exists: linking to it',
        'The starting keyword "Example Keyword" already exists: linking to it',
        'The starting keyword "gwlad" already exists: linking to it',
        'The starting organisation "Example Child Body" already exists: linking to it',
        'The starting organisation "Example Parent Agency" already exists: linking to it'
      ])
      expect(log.warn).not.toHaveBeenCalled()
    })

    test('after start-up stopped part way, adds what is missing and links to what was added', async () => {
      await run()
      await db.collection('dataAssets').deleteMany({})
      await db.collection('dataAssetChanges').deleteMany({})
      await db.collection('keywords').deleteOne({ name: 'gwlad' })
      await db.collection('dataServices').deleteMany({})

      await run({ now: LATER })

      const [dataAsset] = await all('dataAssets')
      const [service] = await all('dataServices')
      const welsh = await named('keywords', 'name', 'gwlad')
      expect(await counts()).toMatchObject({
        organisations: 2,
        dataServices: 1,
        keywords: 2,
        dataAssets: 1,
        dataAssetChanges: 1
      })
      expect(dataAsset.keywordIds[1]).toEqual(welsh._id)
      expect(dataAsset.distributions[0].dataServiceId).toEqual(service._id)
    })
  })

  describe('when something else happens meanwhile', () => {
    function duplicateKey(field = 'titleName') {
      return new MongoServerError({
        message: 'Example duplicate key',
        code: 11000,
        keyPattern: { [field]: 1 }
      })
    }

    const created = {
      systemCreatedDateTime: NOW,
      systemCreatedByUserId: USER_ID
    }
    const createdAndUpdated = {
      ...created,
      systemUpdatedDateTime: NOW,
      systemUpdatedByUserId: USER_ID,
      systemRevisionNumber: 1
    }

    // What another instance adds a moment before this one's own insert, with
    // the same name in another case, for each kind of record
    const competingRecords = [
      [
        'an organisation',
        'organisations',
        {
          name: 'example parent agency',
          organisationTypeCode: 'EXECUTIVE_AGENCY',
          ...createdAndUpdated
        }
      ],
      [
        'a delivery group',
        'deliveryGroups',
        {
          name: 'example delivery group',
          organisationId: newId(),
          ...createdAndUpdated
        }
      ],
      [
        'a data service',
        'dataServices',
        { titleName: 'example service', ...createdAndUpdated }
      ],
      [
        'an information asset',
        'informationAssets',
        {
          name: 'example information asset',
          securityClassificationCode: 'OFFICIAL',
          retentionPeriodDescription: 'Kept for 5 years',
          ...createdAndUpdated
        }
      ],
      [
        'a keyword',
        'keywords',
        { name: 'example keyword', languageCode: 'en', ...created }
      ],
      [
        'a data asset',
        'dataAssets',
        {
          identifier: 'DA11119',
          titleName: 'example starting data asset',
          description: 'Added by a user',
          organisationId: newId(),
          publicationStateCode: 'DRAFT',
          systemSearchWords: [],
          systemSearchTitleWords: [],
          systemSearchKeywordWords: [],
          ...createdAndUpdated
        }
      ]
    ]

    test.each(competingRecords)(
      'when %s is added at the same moment, which the unique index makes refuse this one, the other is kept and linked to, and nothing is lost',
      async (_what, collectionName, record) => {
        const competing = { _id: newId(), ...record }
        const insertOne = Collection.prototype.insertOne
        let added = false
        vi.spyOn(Collection.prototype, 'insertOne').mockImplementation(
          async function (document, options) {
            if (this.collectionName === collectionName && !added) {
              added = true
              await insertOne.call(this, competing)
            }
            return insertOne.call(this, document, options)
          }
        )

        await run()

        expect(await all(collectionName)).toContainEqual(competing)
        expect(
          (await all(collectionName)).filter(
            (document) =>
              (document.name ?? document.titleName).toLowerCase() ===
              (competing.name ?? competing.titleName)
          )
        ).toHaveLength(1)
      }
    )
    test('a record that is refused as in use but cannot be found is a failure, not a silent gap', async () => {
      const insertOne = Collection.prototype.insertOne
      vi.spyOn(Collection.prototype, 'insertOne').mockImplementation(
        async function (document, options) {
          if (this.collectionName === 'dataServices') {
            throw duplicateKey()
          }
          return insertOne.call(this, document, options)
        }
      )

      await expect(run()).rejects.toThrow(
        'A starting record could not be added or found: Example Service'
      )
      expect(await all('dataAssets')).toEqual([])
    })

    test('an information asset that is refused as in use but cannot be found is a failure, not a silent gap', async () => {
      const insertOne = Collection.prototype.insertOne
      vi.spyOn(Collection.prototype, 'insertOne').mockImplementation(
        async function (document, options) {
          if (this.collectionName === 'informationAssets') {
            throw duplicateKey('name')
          }
          return insertOne.call(this, document, options)
        }
      )

      await expect(run()).rejects.toThrow(
        'A starting record could not be added or found: Example Information Asset'
      )
      expect(await all('dataAssets')).toEqual([])
    })

    test('an information asset another instance added meanwhile with a different classification is kept, not linked to, and the data asset is still added', async () => {
      const competing = {
        _id: newId(),
        name: 'example information asset',
        securityClassificationCode: 'SECRET',
        retentionPeriodDescription: 'Kept for 5 years',
        ...createdAndUpdated
      }
      const insertOne = Collection.prototype.insertOne
      let added = false
      vi.spyOn(Collection.prototype, 'insertOne').mockImplementation(
        async function (document, options) {
          if (this.collectionName === 'informationAssets' && !added) {
            added = true
            await insertOne.call(this, competing)
          }
          return insertOne.call(this, document, options)
        }
      )
      const log = logger()

      await run({ log })

      expect(await all('informationAssets')).toEqual([competing])
      const [dataAsset] = await all('dataAssets')
      expect(dataAsset).not.toHaveProperty('informationAssetId')
      expect(dataAsset.custodians).toHaveLength(1)
      expect(log.warn).toHaveBeenCalledWith(
        'The existing information asset "Example Information Asset" has a different security classification or retention period from the starting record: the starting data asset is not linked to it'
      )
    })

    test('fails when no data asset identifier is left, adding no data asset', async () => {
      await db
        .collection('identifierSequences')
        .updateOne({}, { $set: { lastIssuedNumber: LAST_IDENTIFIER_POSITION } })

      await expect(run()).rejects.toThrow(
        'No data asset identifier is left for a starting record'
      )
      expect(await all('dataAssets')).toEqual([])
    })

    test('fails with a clear error when a record links to one that is not there, such as a child listed before its parent', async () => {
      const [parent, child] = madeUp.organisations
      const records = addStartingRecordsChange({
        ...madeUp,
        organisations: [child, parent]
      })

      await expect(run({ records })).rejects.toThrow(
        'A starting record links to a missing parent: Example Parent Agency'
      )
    })

    test('fails with a clear error when the data asset links to an information asset or custodian organisation that is not there', async () => {
      const [spec] = madeUp.dataAssets
      const unknownInformationAsset = addStartingRecordsChange({
        ...madeUp,
        dataAssets: [{ ...spec, informationAssetName: 'No Such Asset' }]
      })
      const unknownCustodian = addStartingRecordsChange({
        ...madeUp,
        dataAssets: [
          {
            ...spec,
            custodians: [
              {
                organisationName: 'No Such Body',
                effectiveFromDate: '2026-12-11'
              }
            ]
          }
        ]
      })

      await expect(run({ records: unknownInformationAsset })).rejects.toThrow(
        'A starting record links to a missing information asset: No Such Asset'
      )
      await expect(run({ records: unknownCustodian })).rejects.toThrow(
        'A starting record links to a missing organisation: No Such Body'
      )
      expect(await all('dataAssets')).toEqual([])
    })
  })

  describe('logging what exists', () => {
    const created = (userId) => ({
      systemCreatedDateTime: NOW,
      systemCreatedByUserId: userId
    })
    const createdAndUpdated = (userId) => ({
      ...created(userId),
      systemUpdatedDateTime: NOW,
      systemUpdatedByUserId: userId,
      systemRevisionNumber: 1
    })

    test.each([
      [
        'an organisation',
        'organisations',
        {
          name: 'EXAMPLE PARENT AGENCY',
          organisationTypeCode: 'EXECUTIVE_AGENCY'
        },
        'organisation "Example Parent Agency"'
      ],
      [
        'a data service',
        'dataServices',
        { titleName: 'example service' },
        'data service "Example Service"'
      ],
      [
        'an information asset',
        'informationAssets',
        {
          name: 'example information asset',
          securityClassificationCode: 'OFFICIAL',
          retentionPeriodDescription: 'Kept for 5 years'
        },
        'information asset "Example Information Asset"'
      ]
    ])(
      'says at info that %s already exists and is linked to, and warns, without who added it, when a user added it',
      async (_what, collectionName, fields, label) => {
        await db.collection(collectionName).insertOne({
          _id: newId(),
          ...fields,
          ...createdAndUpdated(USER_ID)
        })
        const log = logger()

        await run({ log })

        expect(log.info).toHaveBeenCalledWith(
          `The starting ${label} already exists: linking to it`
        )
        expect(log.warn).toHaveBeenCalledTimes(1)
        expect(log.warn).toHaveBeenCalledWith(
          `The existing ${label} was added by a user, not seeded: linking to it`
        )
        expect(JSON.stringify(log.warn.mock.calls)).not.toContain(USER_ID)
        expect(JSON.stringify(log.info.mock.calls)).not.toContain(USER_ID)
      }
    )

    test('says a keyword a user added already exists, and warns', async () => {
      await db.collection('keywords').insertOne({
        _id: newId(),
        name: 'EXAMPLE KEYWORD',
        languageCode: 'en',
        ...created(USER_ID)
      })
      const log = logger()

      await run({ log })

      expect(log.warn).toHaveBeenCalledWith(
        'The existing keyword "Example Keyword" was added by a user, not seeded: linking to it'
      )
    })

    test('says a data asset a user added is skipped, and warns', async () => {
      await db.collection('dataAssets').insertOne({
        _id: newId(),
        identifier: 'DA11111',
        titleName: 'example starting data asset',
        description: 'Added by a user',
        organisationId: newId(),
        publicationStateCode: 'DRAFT',
        systemSearchWords: [],
        systemSearchTitleWords: [],
        systemSearchKeywordWords: [],
        ...createdAndUpdated(USER_ID)
      })
      const log = logger()

      await run({ log })

      expect(log.info).toHaveBeenCalledWith(
        'The starting data asset "Example Starting Data Asset" already exists: skipped'
      )
      expect(log.warn).toHaveBeenCalledWith(
        'The existing data asset "Example Starting Data Asset" was added by a user, not seeded: skipped'
      )
    })

    test('does not warn about a record the service seeded', async () => {
      await db.collection('dataServices').insertOne({
        _id: newId(),
        titleName: 'Example Service',
        ...createdAndUpdated('system')
      })
      const log = logger()

      await run({ log })

      expect(log.warn).not.toHaveBeenCalled()
    })

    test('looks a keyword up once, in the repository, and again only when it already existed', async () => {
      const findOne = vi.spyOn(Collection.prototype, 'findOne')

      await run()
      const keywordLookups = () =>
        findOne.mock.contexts.filter(
          (collection) => collection.collectionName === 'keywords'
        ).length
      const whenAdded = keywordLookups()
      findOne.mockClear()
      await run({ now: LATER })

      // `findOrAddKeyword` looks for each of the 2 keywords once to add
      // them, and a second time when it already exists, for who added it
      expect(whenAdded).toBe(2)
      expect(keywordLookups()).toBe(4)
    })

    test('fails, rather than link to nothing, when a keyword that existed has gone by the time it is read again', async () => {
      await run()
      const findOne = Collection.prototype.findOne
      vi.spyOn(Collection.prototype, 'findOne').mockImplementation(
        async function (...args) {
          // The second read, which asks who created the keyword
          const [, options] = args
          if (
            this.collectionName === 'keywords' &&
            options?.projection?.systemCreatedByUserId === 1
          ) {
            return null
          }
          return findOne.apply(this, args)
        }
      )

      await expect(run({ now: LATER })).rejects.toThrow(
        'A starting record could not be added or found:'
      )
    })
  })

  describe('reading the seeded lists', () => {
    test('reads every reference list the codes are checked against from the primary, right after seeding', async () => {
      const find = vi.spyOn(Collection.prototype, 'find')

      await run()

      const reads = find.mock.calls
        .map(([filter, options], position) => ({
          filter,
          options,
          collection: find.mock.contexts[position].collectionName
        }))
        .filter(({ filter }) => filter?.code?.$in !== undefined)
      expect(reads.map(({ collection }) => collection).sort()).toEqual([
        'accessMethods',
        'categories',
        'dataAssetLifecycleStates',
        'dataAssetTypes',
        'distributionFormats',
        'distributionTypes',
        'domains',
        'jurisdictions',
        'organisationTypes'
      ])
      for (const { options } of reads) {
        expect(options.readPreference).toBe('primary')
      }
    })
  })

  describe('in order', () => {
    test('issues identifiers to the data assets in the order they are listed, and adds each parent organisation before its children', async () => {
      const [first] = madeUp.dataAssets
      const records = addStartingRecordsChange({
        ...madeUp,
        dataAssets: [
          first,
          { ...first, titleName: 'Example Second Starting Data Asset' },
          { ...first, titleName: 'Example Third Starting Data Asset' }
        ]
      })

      await run({ records })

      const dataAssets = await db
        .collection('dataAssets')
        .find({})
        .sort({ identifier: 1 })
        .toArray()
      expect(
        dataAssets.map(({ identifier, titleName }) => [identifier, titleName])
      ).toEqual([
        ['DA11111', 'Example Starting Data Asset'],
        ['DA11112', 'Example Second Starting Data Asset'],
        ['DA11113', 'Example Third Starting Data Asset']
      ])
      const organisations = await db
        .collection('organisations')
        .find({})
        .sort({ systemCreatedDateTime: 1, _id: 1 })
        .toArray()
      const parent = organisations.find(
        ({ name }) => name === 'Example Parent Agency'
      )
      const child = organisations.find(
        ({ name }) => name === 'Example Child Body'
      )
      expect(child.parentOrganisationId).toEqual(parent._id)
    })
  })

  describe('a code that is not in the seeded lists', () => {
    test.each([
      [
        'a category',
        {
          dataAssets: [
            { ...madeUp.dataAssets[0], categoryCodes: ['NO_SUCH_CATEGORY'] }
          ]
        },
        'categories NO_SUCH_CATEGORY'
      ],
      [
        'an organisation type',
        {
          organisations: [
            {
              ...madeUp.organisations[0],
              organisationTypeCode: 'NO_SUCH_TYPE'
            },
            madeUp.organisations[1]
          ]
        },
        'organisationTypes NO_SUCH_TYPE'
      ],
      [
        'a security classification',
        {
          informationAssets: [
            {
              ...madeUp.informationAssets[0],
              securityClassificationCode: 'NO_SUCH_CLASS'
            }
          ]
        },
        'securityClassifications NO_SUCH_CLASS'
      ],
      [
        'an update frequency',
        {
          dataAssets: [
            { ...madeUp.dataAssets[0], updateFrequencyCode: 'HOURLY' }
          ]
        },
        'updateFrequencies HOURLY'
      ],
      [
        'a keyword language',
        { keywords: [{ name: 'Example Keyword', languageCode: 'fr' }] },
        'keyword languages fr'
      ]
    ])(
      'fails with a clear error naming %s, and adds nothing',
      async (_what, changed, expected) => {
        const records = addStartingRecordsChange({ ...madeUp, ...changed })

        await expect(run({ records })).rejects.toThrow(
          `The starting records use codes that are not in the seeded lists: ${expected}`
        )

        expect(await counts()).toEqual({
          organisations: 0,
          deliveryGroups: 0,
          dataServices: 0,
          informationAssets: 0,
          keywords: 0,
          dataAssets: 0,
          dataAssetChanges: 0
        })
      }
    )
  })

  describe('the data architect’s starting records', () => {
    test('are added as the workbook gives them, and added once', async () => {
      await run({ records: addStartingRecords })

      expect(await counts()).toEqual({
        organisations: 3,
        deliveryGroups: 1,
        dataServices: 1,
        informationAssets: 3,
        keywords: 21,
        dataAssets: 1,
        dataAssetChanges: 1
      })
      const [dataAsset] = await all('dataAssets')
      const [spec] = startingRecords.dataAssets
      expect(dataAsset).toMatchObject({
        identifier: 'DA11111',
        titleName: spec.titleName,
        publicationStateCode: 'DRAFT',
        governanceAssignments: [],
        categoryCodes: ['BOVINE', 'OVINE'],
        jurisdictionCodes: ['GB-GBN'],
        updateFrequencyCode: 'DAILY',
        dataAssetTypeCode: 'MASTER_DATA',
        domainCode: 'ANIMAL',
        lifecycleStateCode: 'ACTIVE'
      })
      expect(dataAsset).toHaveProperty('informationAssetId')
      expect(dataAsset).not.toHaveProperty('relationships')
      const keywords = await db
        .collection('keywords')
        .find({ _id: { $in: dataAsset.keywordIds } })
        .toArray()
      const nameOf = (id) =>
        keywords.find((keyword) =>
          idFromText(keyword._id.toHexString()).equals(id)
        ).name
      expect(dataAsset.keywordIds.map(nameOf)).toEqual([
        'Identifiers',
        'Cattle',
        'Sheep'
      ])
      expect(dataAsset.distributions).toHaveLength(1)
      expect(dataAsset.distributions[0]).toMatchObject({
        distributionTypeCode: 'API',
        accessMethodCode: 'REST_API',
        distributionFormatCode: 'JSON'
      })
      expect(dataAsset.distributions[0]).not.toHaveProperty('licenceCode')
      expect(dataAsset.distributions[0]).not.toHaveProperty(
        'authenticationMethodCode'
      )
      expect(dataAsset.distributions[0]).not.toHaveProperty('accessReference')
      const [service] = await all('dataServices')
      expect(service).not.toHaveProperty('endpointReference')
      expect(
        (await all('informationAssets')).map(({ name }) => name).sort()
      ).toEqual([
        'Animal Disease Records',
        'Livestock Traceability Records',
        'Livestock Unique Identifiers'
      ])
      const unique = await named(
        'informationAssets',
        'name',
        'Livestock Unique Identifiers'
      )
      expect(unique).toMatchObject({
        securityClassificationCode: 'OFFICIAL',
        retentionPeriodDescription: '10 years after animal deceased',
        systemCreatedByUserId: 'system'
      })
      expect(dataAsset.informationAssetId).toEqual(unique._id)
      const ddts = await named(
        'organisations',
        'name',
        'Digital, Data and Technology Services'
      )
      expect(dataAsset.validFromDate).toEqual(
        new Date('2026-12-11T00:00:00.000Z')
      )
      expect(dataAsset.custodians).toEqual([
        {
          _id: expect.anything(),
          organisationId: ddts._id,
          effectiveFromDate: new Date('2026-12-11T00:00:00.000Z')
        }
      ])
    })

    test('are added once: starting twice adds nothing the second time', async () => {
      await run({ records: addStartingRecords })
      const first = await counts()
      const firstDataAssets = await all('dataAssets')

      await run({ records: addStartingRecords, now: LATER })

      expect(await counts()).toEqual(first)
      expect(await all('dataAssets')).toEqual(firstDataAssets)
    })
  })
})
