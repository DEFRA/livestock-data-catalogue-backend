import { connectToTestDatabase } from '#test/helpers/test-database.js'
import { newId } from '#/repositories/ids.js'
import {
  SYSTEM_USER_ID,
  createdAndUpdatedAttributes,
  createdAttributes,
  revisionOutcomes,
  updateAtRevision
} from '#/repositories/system-attributes.js'

const CREATOR_ID = 'aaaaaaaa-1111-4111-8111-111111111111'
const EDITOR_ID = 'bbbbbbbb-2222-4222-8222-222222222222'
const CREATED_AT = new Date('2026-11-01T09:00:00.000Z')
const UPDATED_AT = new Date('2026-11-02T10:30:00.000Z')

describe('#system attributes', () => {
  test('records who created a record that is only ever created, and when', () => {
    expect(createdAttributes({ userId: CREATOR_ID, now: CREATED_AT })).toEqual({
      systemCreatedDateTime: CREATED_AT,
      systemCreatedByUserId: CREATOR_ID
    })
  })

  test('starts a record that can change at revision 1, last updated when it was created', () => {
    expect(
      createdAndUpdatedAttributes({ userId: CREATOR_ID, now: CREATED_AT })
    ).toEqual({
      systemCreatedDateTime: CREATED_AT,
      systemCreatedByUserId: CREATOR_ID,
      systemUpdatedDateTime: CREATED_AT,
      systemUpdatedByUserId: CREATOR_ID,
      systemRevisionNumber: 1
    })
  })

  test('names the system, not a person, as the creator of seeded values', () => {
    expect(SYSTEM_USER_ID).toBe('system')
  })
})

describe('#updateAtRevision', () => {
  let testDatabase
  let records

  beforeAll(async () => {
    testDatabase = await connectToTestDatabase()
    records = testDatabase.db.collection('records')
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  afterAll(async () => {
    await testDatabase.drop()
  })

  async function insertRecord() {
    const record = {
      _id: newId(),
      name: 'Example record',
      viewCount: 1,
      ...createdAndUpdatedAttributes({ userId: CREATOR_ID, now: CREATED_AT })
    }
    await records.insertOne(record)
    return record
  }

  test('saves a change made at the latest revision, and moves the revision on by 1', async () => {
    const record = await insertRecord()

    const result = await updateAtRevision(records, {
      id: record._id,
      revision: 1,
      update: { $set: { name: 'Renamed record' }, $inc: { viewCount: 2 } },
      userId: EDITOR_ID,
      now: UPDATED_AT
    })

    expect(result.outcome).toBe(revisionOutcomes.updated)
    expect(result.document).toEqual({
      ...record,
      name: 'Renamed record',
      viewCount: 3,
      systemUpdatedDateTime: UPDATED_AT,
      systemUpdatedByUserId: EDITOR_ID,
      systemRevisionNumber: 2
    })
    expect(await records.findOne({ _id: record._id })).toEqual(result.document)
  })

  test('saves nothing when someone else saved first, and says the revision no longer matches', async () => {
    const record = await insertRecord()
    await updateAtRevision(records, {
      id: record._id,
      revision: 1,
      update: { $set: { name: 'First change' } },
      userId: EDITOR_ID,
      now: UPDATED_AT
    })

    const result = await updateAtRevision(records, {
      id: record._id,
      revision: 1,
      update: { $set: { name: 'Second change' } },
      userId: CREATOR_ID,
      now: UPDATED_AT
    })

    expect(result).toEqual({
      outcome: revisionOutcomes.revisionMismatch,
      document: null
    })
    expect(await records.findOne({ _id: record._id })).toMatchObject({
      name: 'First change',
      systemRevisionNumber: 2
    })
  })

  test('says the record is not found when there is no record with that ID', async () => {
    const result = await updateAtRevision(records, {
      id: newId(),
      revision: 1,
      update: { $set: { name: 'Nobody' } },
      userId: EDITOR_ID,
      now: UPDATED_AT
    })

    expect(result).toEqual({
      outcome: revisionOutcomes.notFound,
      document: null
    })
  })

  test('stores the revision as a whole number, as the validators require', async () => {
    const record = await insertRecord()
    await updateAtRevision(records, {
      id: record._id,
      revision: 1,
      update: { $set: { name: 'Typed record' } },
      userId: EDITOR_ID,
      now: UPDATED_AT
    })

    const matching = await records.countDocuments({
      _id: record._id,
      systemRevisionNumber: { $type: 'int' }
    })

    expect(matching).toBe(1)
  })

  test('checks whether the record exists on the primary, so a secondary that is behind cannot say it is not found', async () => {
    const record = await insertRecord()
    const countDocuments = vi.spyOn(records, 'countDocuments')

    await updateAtRevision(records, {
      id: record._id,
      revision: 7,
      update: { $set: { name: 'Too late' } },
      userId: EDITOR_ID,
      now: UPDATED_AT
    })

    expect(countDocuments).toHaveBeenCalledWith(
      { _id: record._id },
      expect.objectContaining({ readPreference: 'primary', maxTimeMS: 5000 })
    )
  })

  test('says the revision no longer matches inside the caller’s transaction, reading from the primary as transactions require', async () => {
    const record = await insertRecord()

    const result = await testDatabase.client.withSession(async (session) => {
      session.startTransaction()
      const outcome = await updateAtRevision(records, {
        id: record._id,
        revision: 7,
        update: { $set: { name: 'Too late' } },
        userId: EDITOR_ID,
        now: UPDATED_AT,
        session
      })
      await session.abortTransaction()
      return outcome
    })

    expect(result).toEqual({
      outcome: revisionOutcomes.revisionMismatch,
      document: null
    })
  })

  describe('refusing a change that could get round the checks', () => {
    async function expectRefused(change, message) {
      const record = await insertRecord()

      await expect(
        updateAtRevision(records, {
          id: record._id,
          revision: 1,
          update: { $set: { name: 'Should not be saved' } },
          userId: EDITOR_ID,
          now: UPDATED_AT,
          ...change
        })
      ).rejects.toThrow(message)
      expect(await records.findOne({ _id: record._id })).toEqual(record)
    }

    test.each([
      ['a query operator', { $gte: 1 }],
      ['text', '1'],
      ['revision 0', 0],
      ['a fraction', 1.5]
    ])('refuses %s as the revision', async (_description, revision) => {
      await expectRefused(
        { revision },
        'A revision must be a whole number of 1 or more'
      )
    })

    test('refuses an ID that is text rather than a BSON UUID', async () => {
      await expectRefused(
        { id: 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee' },
        'A record ID must be a BSON UUID'
      )
    })

    test.each([
      ['$rename', { $rename: { name: 'title' } }],
      ['$setOnInsert', { $setOnInsert: { name: 'Inserted' } }],
      ['$currentDate', { $currentDate: { systemUpdatedDateTime: true } }]
    ])('refuses the %s update operator', async (operator, update) => {
      await expectRefused(
        { update },
        `The update operator ${operator} is not allowed`
      )
    })

    test.each([
      ['set who created it', { $set: { systemCreatedByUserId: EDITOR_ID } }],
      ['remove when it was created', { $unset: { systemCreatedDateTime: '' } }],
      ['move its revision on', { $inc: { systemRevisionNumber: 5 } }],
      ['change its ID', { $set: { _id: newId() } }],
      [
        'change part of a system attribute',
        { $set: { 'systemCreatedDateTime.x': 1 } }
      ],
      ['use an operator as a field', { $set: { $where: 'true' } }]
    ])('refuses an update that tries to %s', async (_description, update) => {
      await expectRefused(
        { update },
        'An update cannot change the audit and revision attributes'
      )
    })
  })

  test('applies the change inside the caller’s transaction when given its session', async () => {
    const record = await insertRecord()

    await testDatabase.client.withSession(async (session) => {
      session.startTransaction()
      await updateAtRevision(records, {
        id: record._id,
        revision: 1,
        update: { $set: { name: 'Abandoned change' } },
        userId: EDITOR_ID,
        now: UPDATED_AT,
        session
      })
      await session.abortTransaction()
    })

    expect(await records.findOne({ _id: record._id })).toMatchObject({
      name: 'Example record',
      systemRevisionNumber: 1
    })
  })
})
