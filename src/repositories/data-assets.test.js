import { LockManager } from 'mongo-locks'

import { collectionNames } from '#/database/collection-names.js'
import { DATA_ASSET_IDENTIFIER_SEQUENCE } from '#/database/identifier-sequence.js'
import { setUpDatabase } from '#/database/set-up.js'
import { MAX_DATA_ASSET_LIST_ITEMS } from '#/common/constants/limits.js'
import { identifierAt } from '#/domain/identifiers.js'
import {
  addDataAssetChange,
  deleteDataAssetChanges
} from '#/repositories/data-asset-changes.js'
import { toDataAsset } from '#/repositories/data-asset-documents.js'
import {
  addDataAssetRelationship,
  changeDataAsset,
  newRelationshipId,
  removeDataAssetRelationship
} from '#/repositories/data-asset-updates.js'
import {
  addDataAsset,
  dataAssetLockName,
  dataAssetOutcomes,
  deleteDraftDataAsset,
  findDataAsset,
  findDataAssetsByIdentifiers,
  isTitleNameInUse
} from '#/repositories/data-assets.js'
import { issueNextIdentifierPosition } from '#/repositories/identifier-sequences.js'
import { newId } from '#/repositories/ids.js'
import { findPeople } from '#/repositories/people.js'
import { findSupportingRecords } from '#/repositories/supporting-records.js'
import { validDocument } from '#test/helpers/catalogue-documents.js'
import { connectToTestDatabase } from '#test/helpers/test-database.js'

const NOW = new Date('2026-11-25T10:15:00.000Z')
const TODAY = new Date('2026-11-25T00:00:00.000Z')
const USER_ID = 'eeeeeeee-5555-4555-8555-555555555555'
const ORGANISATION_ID = '00000000-0000-4000-8000-000000000101'
const PERSON_ID = '00000000-0000-4000-8000-000000000201'

describe('#data assets repository', () => {
  let testDatabase
  let database

  beforeAll(async () => {
    testDatabase = await connectToTestDatabase()
    const { db, client } = testDatabase
    await setUpDatabase({
      db,
      locker: new LockManager(db.collection('mongo-locks')),
      logger: { info: vi.fn(), warn: vi.fn() },
      oneOffChanges: []
    })
    database = {
      db,
      client,
      transactionsSupported: true,
      logger: { error: vi.fn(), warn: vi.fn() }
    }
  })

  afterEach(async () => {
    await database.db.collection(collectionNames.dataAssets).deleteMany({})
  })

  afterAll(async () => {
    await testDatabase.drop()
  })

  function draft(fields = {}) {
    return {
      identifier: 'DA11111',
      titleName: 'Example Animal Movements',
      description: 'Example movements between holdings',
      organisationId: ORGANISATION_ID,
      stewardPersonId: PERSON_ID,
      today: TODAY,
      ...fields
    }
  }

  const change = { userId: USER_ID, now: NOW, roleCode: 'DATA_STEWARD' }

  test('only reads and writes data assets by a data asset identifier, so a request value can never be a query operator', async () => {
    const operator = { $ne: null }

    await expect(findDataAsset(database.db, operator)).rejects.toThrow(
      TypeError
    )
    await expect(
      findDataAssetsByIdentifiers(database.db, ['DA1111L'])
    ).rejects.toThrow(TypeError)
    await expect(
      addDataAsset(database, draft({ identifier: 'DA1111I' }), change)
    ).rejects.toThrow(TypeError)
    await expect(
      deleteDraftDataAsset(database, {
        id: newId().toHexString(),
        identifier: operator,
        revision: 1
      })
    ).rejects.toThrow(TypeError)
    expect(() => dataAssetLockName('DA1111L')).toThrow(TypeError)
  })

  test('LDATSPR-68: adds a draft the service makes itself, with no steward, its own details and search words, and one CREATED entry made by SYSTEM', async () => {
    const deliveryGroupId = newId()
    const keywordId = newId()

    const result = await addDataAsset(
      database,
      {
        ...draft({
          titleName: 'Example Starting Record',
          stewardPersonId: undefined
        }),
        keywordNames: ['Example keyword'],
        details: {
          domainCode: 'ANIMAL',
          categoryCodes: ['BOVINE'],
          deliveryGroupId,
          keywordIds: [keywordId]
        }
      },
      { userId: 'system', now: NOW, roleCode: 'SYSTEM' }
    )

    expect(result.added).toBe(true)
    const stored = await database.db
      .collection(collectionNames.dataAssets)
      .findOne({ identifier: 'DA11111' })
    expect(stored).toMatchObject({
      titleName: 'Example Starting Record',
      publicationStateCode: 'DRAFT',
      domainCode: 'ANIMAL',
      categoryCodes: ['BOVINE'],
      deliveryGroupId,
      keywordIds: [keywordId],
      governanceAssignments: [],
      metadataDate: TODAY,
      reviewFrequencyMonthQuantity: 12,
      systemCreatedByUserId: 'system',
      systemRevisionNumber: 1
    })
    expect(stored.systemSearchKeywordWords).toEqual(['example', 'keyword'])
    const history = await database.db
      .collection(collectionNames.dataAssetChanges)
      .find({ dataAssetId: stored._id })
      .toArray()
    expect(history).toEqual([
      expect.objectContaining({
        changeTypeCode: 'CREATED',
        madeByRoleCode: 'SYSTEM',
        systemCreatedByUserId: 'system',
        itemChanges: []
      })
    ])
    await database.db
      .collection(collectionNames.dataAssetChanges)
      .deleteMany({ dataAssetId: stored._id })
  })

  test('LDATSPR-69: a starting record’s details can give an information asset, a valid from date and custodians, in stored form', async () => {
    const informationAssetId = newId()
    const organisationId = newId()
    const custodianId = newId()
    const validFromDate = new Date('2026-12-11T00:00:00.000Z')

    await addDataAsset(
      database,
      {
        ...draft({
          titleName: 'Example Starting Record',
          stewardPersonId: undefined
        }),
        details: {
          informationAssetId,
          validFromDate,
          custodians: [
            {
              _id: custodianId,
              organisationId,
              effectiveFromDate: validFromDate
            }
          ]
        }
      },
      { userId: 'system', now: NOW, roleCode: 'SYSTEM' }
    )

    const stored = await database.db
      .collection(collectionNames.dataAssets)
      .findOne({ identifier: 'DA11111' })
    expect(stored).toMatchObject({
      informationAssetId,
      validFromDate,
      custodians: [
        { _id: custodianId, organisationId, effectiveFromDate: validFromDate }
      ]
    })
    await database.db
      .collection(collectionNames.dataAssetChanges)
      .deleteMany({ dataAssetId: stored._id })
  })

  test.each([
    'publicationStateCode',
    'governanceAssignments',
    'identifier',
    'titleName',
    'organisationId',
    'systemCreatedByUserId',
    'systemRevisionNumber',
    '_id',
    '$where'
  ])(
    'a starting record’s details can never set %s, which only the service or the rules set: a TypeError, and nothing saved',
    async (field) => {
      await expect(
        addDataAsset(
          database,
          {
            ...draft({ stewardPersonId: undefined }),
            details: { domainCode: 'ANIMAL', [field]: 'X' }
          },
          { userId: 'system', now: NOW, roleCode: 'SYSTEM' }
        )
      ).rejects.toThrow(
        new TypeError(
          `A starting record can't set the data asset field ${field}`
        )
      )

      expect(
        await database.db
          .collection(collectionNames.dataAssets)
          .countDocuments()
      ).toBe(0)
    }
  )

  test('only saves text as a title or description', async () => {
    await expect(isTitleNameInUse(database.db, { $gt: '' })).rejects.toThrow(
      TypeError
    )
    await expect(
      addDataAsset(database, draft({ description: { $gt: '' } }), change)
    ).rejects.toThrow(TypeError)
  })

  test('a change only sets or removes a data asset’s details, never its owner, identifier or the dates the service sets, and never removes its title', async () => {
    const id = newId().toHexString()
    const changing = (set, unset = []) =>
      changeDataAsset(database, {
        id,
        revision: 1,
        set,
        unset,
        today: TODAY,
        entries: [],
        userId: USER_ID,
        now: NOW
      })

    for (const field of [
      'organisationId',
      'identifier',
      'acceptanceDate',
      'governanceAssignments',
      '$where'
    ]) {
      await expect(changing({ [field]: 'X' })).rejects.toThrow(TypeError)
    }
    await expect(changing({}, ['titleName'])).rejects.toThrow(TypeError)
    await expect(changing({}, ['publicationStateCode'])).rejects.toThrow(
      TypeError
    )
  })

  test('says a data asset that doesn’t exist was not found when its details change', async () => {
    const result = await changeDataAsset(database, {
      id: newId().toHexString(),
      revision: 1,
      set: { versionNumber: '2' },
      unset: [],
      today: TODAY,
      entries: [],
      userId: USER_ID,
      now: NOW
    })

    expect(result).toEqual({ outcome: dataAssetOutcomes.notFound })
  })

  test('only adds a relationship with text for its target, type and description, and removes one by its internal ID', async () => {
    const change = {
      id: newId().toHexString(),
      revision: 1,
      today: TODAY,
      userId: USER_ID,
      now: NOW
    }

    for (const relationship of [
      { targetResourceIdentifier: { $ne: null }, relationshipTypeCode: 'X' },
      { targetResourceIdentifier: 'DA11112', relationshipTypeCode: 7 },
      {
        targetResourceIdentifier: 'DA11112',
        relationshipTypeCode: 'RELATED_TO',
        description: { $gt: '' }
      }
    ]) {
      await expect(
        addDataAssetRelationship(database, {
          ...change,
          relationship: { id: newRelationshipId(), ...relationship },
          returnedToDraft: false,
          entries: []
        })
      ).rejects.toThrow(TypeError)
    }
    await expect(
      addDataAssetRelationship(database, {
        ...change,
        relationship: {
          id: { $ne: null },
          targetResourceIdentifier: 'DA11112',
          relationshipTypeCode: 'RELATED_TO'
        },
        returnedToDraft: false,
        entries: []
      })
    ).rejects.toThrow(TypeError)
    await expect(
      removeDataAssetRelationship(database, {
        ...change,
        relationshipId: { $ne: null },
        returnedToDraft: false,
        entries: []
      })
    ).rejects.toThrow(TypeError)
  })

  test('a change only ever sends a data asset back to Draft: never to another state', async () => {
    await expect(
      changeDataAsset(database, {
        id: newId().toHexString(),
        revision: 1,
        set: { publicationStateCode: 'PUBLISHED' },
        unset: [],
        today: TODAY,
        entries: [],
        userId: USER_ID,
        now: NOW
      })
    ).rejects.toThrow('A change can only send a data asset back to Draft')
  })

  test('a relationship change that sends a published data asset back to Draft saves its state and history entries with it', async () => {
    const document = {
      ...validDocument(collectionNames.dataAssets),
      publicationStateCode: 'PUBLISHED',
      relationships: []
    }
    await database.db.collection(collectionNames.dataAssets).insertOne(document)
    const relationshipId = newRelationshipId()

    const result = await addDataAssetRelationship(database, {
      id: document._id.toHexString(),
      revision: 1,
      relationship: {
        id: relationshipId,
        targetResourceIdentifier: 'https://example.org/keeper-reports',
        relationshipTypeCode: 'RELATED_TO'
      },
      today: TODAY,
      returnedToDraft: true,
      entries: [
        {
          changeTypeCode: 'CHANGED',
          madeByRoleCode: 'DATA_STEWARD',
          attributeChanges: [],
          itemChanges: [
            {
              memberName: 'dataAssetRelationships',
              changeKindCode: 'ADDED',
              itemId: relationshipId
            }
          ],
          systemCreatedDateTime: NOW,
          systemCreatedByUserId: USER_ID
        }
      ],
      userId: USER_ID,
      now: NOW
    })

    expect(result.outcome).toBe(dataAssetOutcomes.updated)
    expect(result.dataAsset.publicationStateCode).toBe('DRAFT')
    expect(result.dataAsset.metadataDate).toEqual(TODAY)
    const [entry] = await database.db
      .collection(collectionNames.dataAssetChanges)
      .find({ dataAssetId: document._id })
      .toArray()
    expect(entry.itemChanges[0].itemId.toHexString()).toBe(relationshipId)
    expect(result.dataAsset.relationships.map(({ id }) => id)).toEqual([
      relationshipId
    ])
  })

  test('only leaves out a data asset identifier when checking a title', async () => {
    await expect(
      isTitleNameInUse(database.db, 'Example', {
        exceptIdentifier: { $ne: null }
      })
    ).rejects.toThrow(TypeError)
  })

  test('only deletes at a revision that is a whole number', async () => {
    await expect(
      deleteDraftDataAsset(database, {
        id: newId().toHexString(),
        identifier: 'DA11111',
        revision: '1'
      })
    ).rejects.toThrow(TypeError)
  })

  test('says a draft that doesn’t exist was not found', async () => {
    const result = await deleteDraftDataAsset(database, {
      id: newId().toHexString(),
      identifier: 'DA11111',
      revision: 1
    })

    expect(result).toEqual({ outcome: dataAssetOutcomes.notFound })
  })

  test('reads at most a data asset’s relationships’ targets at once, and nothing for none', async () => {
    const tooMany = Array.from(
      { length: MAX_DATA_ASSET_LIST_ITEMS.relationships + 1 },
      (_value, index) => identifierAt(index)
    )

    await expect(
      findDataAssetsByIdentifiers(database.db, tooMany)
    ).rejects.toThrow(TypeError)
    expect(await findDataAssetsByIdentifiers(database.db, [])).toEqual([])
  })

  test('a missing identifier sequence is a fault, never "no identifiers remain"', async () => {
    const sequences = database.db.collection(
      collectionNames.identifierSequences
    )
    const sequence = await sequences.findOne({
      name: DATA_ASSET_IDENTIFIER_SEQUENCE
    })
    await sequences.deleteOne({ _id: sequence._id })

    try {
      await expect(issueNextIdentifierPosition(database.db)).rejects.toThrow(
        'The data asset identifier sequence is missing'
      )
    } finally {
      await sequences.insertOne(sequence)
    }
  })

  test('only writes change history entries for a data asset’s internal ID', async () => {
    await expect(
      addDataAssetChange(database.db, 'DA11111', {})
    ).rejects.toThrow(TypeError)
    await expect(
      deleteDataAssetChanges(database.db, { $ne: null })
    ).rejects.toThrow(TypeError)
  })

  test('gives a distribution with no data service without one', () => {
    const { _id, ...distribution } = validDocument(collectionNames.dataAssets)
      .distributions[0]
    delete distribution.dataServiceId

    const dataAsset = toDataAsset({
      _id: newId(),
      distributions: [{ _id, ...distribution }]
    })

    expect(dataAsset.distributions[0]).not.toHaveProperty('dataServiceId')
    expect(dataAsset.distributions[0].id).toBe(_id.toHexString())
  })

  test('reads at most 250 people, and nothing for none', async () => {
    const tooMany = Array.from({ length: 251 }, () => newId().toHexString())

    await expect(findPeople(database.db, tooMany)).rejects.toThrow(TypeError)
    expect(await findPeople(database.db, [])).toEqual([])
  })

  test('reads only keywords, information assets and data services, at most 50 at once, and nothing for none', async () => {
    const tooMany = Array.from({ length: 51 }, () => newId().toHexString())

    await expect(
      findSupportingRecords(database.db, collectionNames.keywords, tooMany)
    ).rejects.toThrow(TypeError)
    await expect(
      findSupportingRecords(database.db, collectionNames.people, [])
    ).rejects.toThrow(TypeError)
    expect(
      await findSupportingRecords(database.db, collectionNames.dataServices, [])
    ).toEqual([])
  })
})
