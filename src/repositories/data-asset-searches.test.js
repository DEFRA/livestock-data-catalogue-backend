import { LockManager } from 'mongo-locks'

import { collectionNames } from '#/database/collection-names.js'
import { setUpDatabase } from '#/database/set-up.js'
import {
  FACET_NAMES,
  SORT_VALUES,
  countFacets,
  searchDataAssets
} from '#/repositories/data-asset-searches.js'
import { wordsOf } from '#/domain/search-words.js'
import { newId } from '#/repositories/ids.js'
import { day, storedAssignment } from '#test/helpers/data-assets.js'
import {
  insertSearchCatalogue,
  visibleSearchTitles
} from '#test/helpers/search-catalogue.js'
import { connectToTestDatabase } from '#test/helpers/test-database.js'

const SET_UP_AT = new Date('2026-12-01T08:00:00.000Z')
const TODAY = day('2026-12-02')
const STEWARD_ID = '00000000-0000-4000-8000-0000000000b1'
const OTHER_STEWARD_ID = '00000000-0000-4000-8000-0000000000b2'
const UNKNOWN_ID = '00000000-0000-4000-8000-0000000000ff'
const FIRST_PAGE = Object.freeze({ skip: 0, limit: 10 })
const EVERY_ITEM = Object.freeze({ skip: 0, limit: 100 })
const VISIBLE = Object.freeze({ visible: true })

function search(fields = {}) {
  return { words: [], filters: {}, sort: [], among: VISIBLE, ...fields }
}

function titlesOf({ dataAssets }) {
  return dataAssets.map(({ titleName }) => titleName)
}

// The steward is a current Data Steward of 2 published data assets and a
// draft, and was, will be or was withdrawn as one of others
const ASSIGNMENTS = Object.freeze({
  DA11111: [storedAssignment(STEWARD_ID, 'DATA_STEWARD')],
  DA11112: [storedAssignment(STEWARD_ID, 'DATA_STEWARD')],
  DA11116: [storedAssignment(STEWARD_ID, 'DATA_STEWARD', { to: '2026-12-02' })],
  DA11117: [
    storedAssignment(STEWARD_ID, 'DATA_STEWARD', { from: '2026-12-02' })
  ],
  DA11118: [storedAssignment(STEWARD_ID, 'DATA_STEWARD', { to: '2026-12-01' })],
  DA11119: [
    storedAssignment(STEWARD_ID, 'DATA_STEWARD', { from: '2026-12-03' })
  ],
  DA1111A: [storedAssignment(STEWARD_ID, 'DATA_STEWARD', { withdrawn: true })],
  DA1111B: [storedAssignment(STEWARD_ID, 'DATA_OWNER')],
  DA1111D: [storedAssignment(OTHER_STEWARD_ID, 'DATA_STEWARD')]
})

describe('#data asset searches repository', () => {
  let testDatabase
  let db
  let ids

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
    ids = await insertSearchCatalogue(db, ASSIGNMENTS)
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  afterAll(async () => {
    await testDatabase.drop()
  })

  // countDocuments runs an aggregation too, so the search's own is the one
  // that sorts or counts facets
  function spyOnAggregate() {
    const aggregate = vi.spyOn(
      db.collection(collectionNames.dataAssets).constructor.prototype,
      'aggregate'
    )
    return {
      aggregate,
      searchCall: () =>
        aggregate.mock.calls.find(([pipeline]) =>
          pipeline.some((stage) => stage.$sort || stage.$facet)
        )
    }
  }

  // Which indexes MongoDB's plan for an aggregation uses, and which it
  // considered. With so few data assets, any index can win the trial, so
  // tests check the plan never scans the whole collection, and that the
  // index they expect was considered
  async function planOf([pipeline, options]) {
    const explained = await db
      .collection(collectionNames.dataAssets)
      .aggregate(pipeline, options)
      .explain('queryPlanner')
    const queryPlanner =
      explained.queryPlanner ?? explained.stages[0].$cursor.queryPlanner
    const indexes = (plan) => JSON.stringify(plan).match(/idx_dataAssets_\w+/g)

    return {
      scansCollection: JSON.stringify(queryPlanner).includes('COLLSCAN'),
      considered: new Set([
        ...indexes(queryPlanner.winningPlan),
        ...(indexes(queryPlanner.rejectedPlans) ?? [])
      ])
    }
  }

  describe('searching what everyone can see', () => {
    test('finds only published and deprecated data assets, by title A to Z, with the total', async () => {
      const found = await searchDataAssets(db, search(), EVERY_ITEM)

      expect(found.total).toBe(12)
      expect(titlesOf(found)).toEqual(visibleSearchTitles)
    })

    test('gives each as a summary, with internal IDs as text', async () => {
      const {
        dataAssets: [first]
      } = await searchDataAssets(db, search(), { skip: 0, limit: 1 })

      expect(Object.keys(first).sort()).toEqual([
        'dataAssetTypeCode',
        'description',
        'domainCode',
        'id',
        'identifier',
        'metadataDate',
        'modificationDate',
        'organisationId',
        'publicationStateCode',
        'systemCreatedDateTime',
        'systemRevisionNumber',
        'systemUpdatedDateTime',
        'titleName'
      ])
      expect(first.organisationId).toBe(ids.organisations.scottish)
    })

    test('counts with the same collation and time limit as the page, so the total counts what the pages hold', async () => {
      const count = vi.spyOn(
        db.collection(collectionNames.dataAssets).constructor.prototype,
        'countDocuments'
      )

      await searchDataAssets(db, search(), FIRST_PAGE)

      expect(count.mock.calls[0][1]).toEqual(
        expect.objectContaining({
          maxTimeMS: expect.any(Number),
          collation: { locale: 'en', strength: 2 }
        })
      )
    })

    test('reads a page past the last as empty, without asking MongoDB for it', async () => {
      const { searchCall } = spyOnAggregate()

      await expect(
        searchDataAssets(db, search(), { skip: 12, limit: 10 })
      ).resolves.toEqual({ total: 12, dataAssets: [] })
      expect(searchCall()).toBeUndefined()
    })

    test('ranks title matches, then keyword matches, then the rest, each by title', async () => {
      const found = await searchDataAssets(
        db,
        search({ words: ['holding'] }),
        EVERY_ITEM
      )

      expect(titlesOf(found)).toEqual([
        'Holding Address',
        'Livestock Holding',
        'Animal Movement',
        'Keeper',
        'Livestock Keeper',
        'Bovine TB Test Results',
        'Movement Restrictions'
      ])
    })

    test('matches only the start of words', async () => {
      const found = await searchDataAssets(
        db,
        search({ words: ['old'] }),
        EVERY_ITEM
      )

      expect(found).toEqual({ total: 0, dataAssets: [] })
    })

    test('sorts as asked, then by title, ignoring the rank', async () => {
      const found = await searchDataAssets(
        db,
        search({ words: ['holding'], sort: ['-modificationDate'] }),
        { skip: 0, limit: 3 }
      )

      expect(titlesOf(found)).toEqual([
        'Bovine TB Test Results',
        'Animal Movement',
        'Livestock Keeper'
      ])
    })

    test('widens with values in one filter, and narrows across filters', async () => {
      const found = await searchDataAssets(
        db,
        search({
          filters: {
            dataAssetType: ['MASTER_DATA'],
            domain: ['HOLDING', 'ADDRESS'],
            organisation: [ids.organisations.payments],
            deliveryGroup: [],
            category: undefined
          }
        }),
        EVERY_ITEM
      )

      expect(titlesOf(found)).toEqual([
        'Holding Address',
        'Keeper',
        'Livestock Holding',
        'Livestock Keeper'
      ])
    })

    test('uses the search words index, with a time limit, and the title collation', async () => {
      const { searchCall } = spyOnAggregate()
      await searchDataAssets(db, search({ words: ['holding'] }), FIRST_PAGE)
      const plan = await planOf(searchCall())

      expect(searchCall()[1]).toEqual(
        expect.objectContaining({
          maxTimeMS: expect.any(Number),
          collation: { locale: 'en', strength: 2 }
        })
      )
      expect(plan.scansCollection).toBe(false)
      expect(plan.considered).toContain('idx_dataAssets_systemSearchWords')
    })

    test('browses by the publication state and title index', async () => {
      const { searchCall } = spyOnAggregate()
      await searchDataAssets(db, search(), FIRST_PAGE)
      const plan = await planOf(searchCall())

      expect(plan.scansCollection).toBe(false)
      expect(plan.considered).toContain(
        'idx_dataAssets_publicationStateCode_titleName'
      )
    })
  })

  describe('recently updated', () => {
    test('sorts by Modification Date from the index that also orders by title ignoring case', async () => {
      const { searchCall } = spyOnAggregate()
      const found = await searchDataAssets(
        db,
        search({ sort: ['-modificationDate'] }),
        { skip: 0, limit: 5 }
      )
      const plan = await planOf(searchCall())

      expect(titlesOf(found)[0]).toBe('Animal Deaths')
      expect(plan.scansCollection).toBe(false)
      expect(plan.considered).toContain(
        'idx_dataAssets_publicationStateCode_modificationDate_titleName'
      )
    })
  })

  describe('the manage list', () => {
    test('gives a data steward the data assets they are a current Data Steward of, in any state, drafts first', async () => {
      const found = await searchDataAssets(
        db,
        search({
          among: { dataStewardPersonId: STEWARD_ID, today: TODAY }
        }),
        EVERY_ITEM
      )

      expect(titlesOf(found)).toEqual([
        'Animal Identity',
        'Animal Movement',
        'Bovine TB Test Results',
        'Old Holdings'
      ])
    })

    test('gives an administrator every data asset, drafts first, then by title', async () => {
      const found = await searchDataAssets(
        db,
        search({ among: { every: true } }),
        EVERY_ITEM
      )

      expect(found.total).toBe(14)
      expect(titlesOf(found).slice(0, 2)).toEqual([
        'Animal Identity',
        'Animal Deaths'
      ])
      expect(titlesOf(found)).toContain('Old Holdings')
    })

    test('narrows by publication state', async () => {
      const found = await searchDataAssets(
        db,
        search({
          among: { every: true },
          filters: { publicationState: ['RETIRED', 'DEPRECATED'] }
        }),
        EVERY_ITEM
      )

      expect(titlesOf(found)).toEqual(['Keeper', 'Old Holdings'])
    })

    test('uses the governance assignments index for a data steward', async () => {
      const { searchCall } = spyOnAggregate()
      await searchDataAssets(
        db,
        search({ among: { dataStewardPersonId: STEWARD_ID, today: TODAY } }),
        FIRST_PAGE
      )
      const plan = await planOf(searchCall())

      expect(plan.scansCollection).toBe(false)
      expect(plan.considered).toContain(
        'idx_dataAssets_governanceAssignments_personId'
      )
    })

    test('gives someone who manages none nothing, without asking MongoDB', async () => {
      const count = vi.spyOn(
        db.collection(collectionNames.dataAssets).constructor.prototype,
        'countDocuments'
      )

      await expect(
        searchDataAssets(db, search({ among: { none: true } }), FIRST_PAGE)
      ).resolves.toEqual({ total: 0, dataAssets: [] })
      expect(count).not.toHaveBeenCalled()
    })
  })

  describe('facets', () => {
    function countsOf(values) {
      return values.map(({ name, count }) => [name, count])
    }

    test('count every published and deprecated data asset with each value, by name A to Z', async () => {
      const facets = await countFacets(db, { words: [], filters: {} })

      expect(Object.keys(facets)).toEqual([...FACET_NAMES])
      expect(countsOf(facets.domain)).toEqual([
        ['Address', 1],
        ['Animal', 3],
        ['Disease & Testing', 1],
        ['Holding', 3],
        ['Operational Intelligence', 1],
        ['Reference Data', 2],
        ['Restrictions & Markers', 1]
      ])
      expect(countsOf(facets.dataAssetType)).toEqual([
        ['Analytical Data', 1],
        ['Master Data', 4],
        ['Reference Data', 2],
        ['Transactional Data', 5]
      ])
      expect(facets.organisation).toEqual([
        {
          value: ids.organisations.animalHealth,
          name: 'Example Animal Health Agency',
          count: 3
        },
        {
          value: ids.organisations.department,
          name: 'Example Department',
          count: 1
        },
        {
          value: ids.organisations.livestockInformation,
          name: 'Example Livestock Information',
          count: 2
        },
        {
          value: ids.organisations.payments,
          name: 'Example Payments Agency',
          count: 4
        },
        {
          value: ids.organisations.scottish,
          name: 'Example Scottish Body',
          count: 1
        },
        { value: ids.organisations.welsh, name: 'Example Welsh Body', count: 1 }
      ])
      expect(countsOf(facets.deliveryGroup)).toEqual([
        ['Animal and Plant Delivery Group', 3],
        ['Farming and Countryside Delivery Group', 1]
      ])
      expect(facets.category.slice(0, 3)).toEqual([
        { value: 'DEATH', name: 'Animal Death', count: 1 },
        { value: 'HEALTH', name: 'Animal Health', count: 1 },
        { value: 'MOVEMENT', name: 'Animal Movement', count: 3 }
      ])
    })

    test('count only data assets the search words find, leaving out values that find none', async () => {
      const facets = await countFacets(db, {
        words: wordsOf('movement'),
        filters: {}
      })

      expect(countsOf(facets.dataAssetType)).toEqual([
        ['Analytical Data', 1],
        ['Transactional Data', 2]
      ])
    })

    test('count each filter alongside the other filters, but not its own', async () => {
      const facets = await countFacets(db, {
        words: [],
        filters: { domain: ['HOLDING'] }
      })
      const everything = await countFacets(db, { words: [], filters: {} })

      expect(countsOf(facets.dataAssetType)).toEqual([['Master Data', 3]])
      expect(facets.domain).toEqual(everything.domain)
    })

    test('leave out a value with no name', async () => {
      const collection = db.collection(collectionNames.dataAssets)
      await collection.updateOne(
        { identifier: 'DA1111F' },
        { $set: { deliveryGroupId: newId() } }
      )
      onTestFinished(() =>
        collection.updateOne(
          { identifier: 'DA1111F' },
          { $unset: { deliveryGroupId: '' } }
        )
      )

      const facets = await countFacets(db, { words: [], filters: {} })

      expect(facets.deliveryGroup).toHaveLength(2)
    })

    test('use the search words index, with a time limit', async () => {
      const { searchCall } = spyOnAggregate()
      await countFacets(db, { words: ['holding'], filters: {} })
      const plan = await planOf(searchCall())

      expect(searchCall()[1].maxTimeMS).toEqual(expect.any(Number))
      expect(plan.scansCollection).toBe(false)
      expect(plan.considered).toContain('idx_dataAssets_systemSearchWords')
    })
  })

  describe('what reaches MongoDB', () => {
    test.each([
      ['words that are not a list', { words: 'holding' }],
      ['a word that is not one of wordsOf’s', { words: ['Holding'] }],
      ['a word with a pattern in it', { words: ['.*'] }],
      ['2 words in one', { words: ['animal movement'] }],
      ['too many words', { words: Array.from({ length: 51 }, () => 'a') }],
      ['an unknown filter', { filters: { colour: ['RED'] } }],
      ['filter values that are not a list', { filters: { domain: 'ANIMAL' } }],
      ['a query operator as a code', { filters: { domain: [{ $ne: null }] } }],
      ['a code that is not one', { filters: { domain: ['animal'] } }],
      ['an ID that is not one', { filters: { organisation: ['DROP'] } }],
      ['an unknown sort', { sort: ['identifier'] }],
      ['an unknown kind of list', { among: { mine: true } }],
      [
        'a manage list without today',
        { among: { dataStewardPersonId: STEWARD_ID } }
      ]
    ])('refuses %s', async (_scenario, fields) => {
      await expect(
        searchDataAssets(db, search(fields), FIRST_PAGE)
      ).rejects.toThrow(TypeError)
    })

    test('refuses a page that is not whole numbers', async () => {
      await expect(
        searchDataAssets(db, search(), { skip: '0', limit: 10 })
      ).rejects.toThrow(TypeError)
    })

    test('refuses search words for facets that are not wordsOf’s', async () => {
      await expect(
        countFacets(db, { words: ['^a'], filters: {} })
      ).rejects.toThrow(TypeError)
    })

    test('offers every sort the API documents', () => {
      expect(SORT_VALUES).toEqual([
        'titleName',
        '-modificationDate',
        '-metadataDate'
      ])
    })

    test('finds nothing for an organisation that owns none', async () => {
      await expect(
        searchDataAssets(
          db,
          search({ filters: { organisation: [UNKNOWN_ID] } }),
          FIRST_PAGE
        )
      ).resolves.toEqual({ total: 0, dataAssets: [] })
    })
  })
})
