import { MongoServerError } from 'mongodb'

import { collectionNames } from '#/database/collection-names.js'
import { searchWordsOf } from '#/domain/search-words.js'
import {
  LIST_ADDRESS,
  captureStdout,
  logLinesIn,
  resetDataAssets,
  seedOrganisationAndPeople,
  sender,
  startDataAssetServer,
  stopDataAssetServer,
  storedAssignment,
  users
} from '#test/helpers/data-assets.js'
import { expectResponseToMatchOpenApi } from '#test/helpers/openapi.js'
import {
  insertSearchDataAssets,
  insertSearchRecords,
  visibleSearchTitles
} from '#test/helpers/search-catalogue.js'

vi.mock('@defra/hapi-auth-oidc', async () =>
  (await import('#test/helpers/web-identity.js')).hapiAuthOidcStandIn()
)

const LIST = Object.freeze({ method: 'GET', path: LIST_ADDRESS })
const UNKNOWN_ID = '00000000-0000-4000-8000-0000000000ff'
const SEARCH_TERMS_TOO_LONG = 'SEARCH_TERMS_TOO_LONG'
const INVALID_QUERY_PARAMETER = 'INVALID_QUERY_PARAMETER'
const MANAGED = 'filter%5Bmanaged%5D=true'

function bodyOf(response) {
  return JSON.parse(response.payload)
}

function titlesOf(response) {
  return bodyOf(response).data.map(({ attributes }) => attributes.titleName)
}

function codesOf(response) {
  return bodyOf(response).errors.map(({ code }) => code)
}

function countsOf(values) {
  return values.map(({ name, count }) => [name, count])
}

// An address with these query parameters, each encoded
function listAddress(parameters = {}) {
  const query = new URLSearchParams(parameters).toString()
  return query === '' ? LIST_ADDRESS : `${LIST_ADDRESS}?${query}`
}

function searchFor(terms, parameters = {}) {
  return listAddress({ 'filter[search]': terms, ...parameters })
}

describe('#data assets: search and browse', () => {
  let server
  let stub
  let send
  let ids
  let personIds
  let assignments

  beforeAll(async () => {
    ;({ server, stub } = await startDataAssetServer())
    send = sender(server)
    ;({ personIds } = await seedOrganisationAndPeople(server.db, stub))
    ids = await insertSearchRecords(server.db)

    // The steward is a current Data Steward of a published data asset, the
    // draft and the retired one, and was, will be, was withdrawn as or is
    // only the Data Owner of others
    assignments = {
      DA11111: [
        storedAssignment(personIds.steward, 'DATA_STEWARD'),
        storedAssignment(personIds.owner, 'DATA_OWNER')
      ],
      DA11112: [storedAssignment(personIds.steward, 'DATA_STEWARD')],
      DA11116: [storedAssignment(personIds.steward, 'DATA_STEWARD')],
      DA11117: [
        storedAssignment(personIds.steward, 'DATA_STEWARD', {
          to: '2026-01-31'
        })
      ],
      DA11118: [
        storedAssignment(personIds.steward, 'DATA_STEWARD', {
          from: '2099-01-01'
        })
      ],
      DA11119: [
        storedAssignment(personIds.steward, 'DATA_STEWARD', {
          withdrawn: true
        })
      ],
      DA1111A: [storedAssignment(personIds.steward, 'DATA_OWNER')],
      DA1111B: [storedAssignment(personIds.otherSteward, 'DATA_STEWARD')]
    }
  })

  beforeEach(async () => {
    await resetDataAssets(server.db)
    await insertSearchDataAssets(server.db, ids, assignments)
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  afterAll(async () => {
    await stopDataAssetServer(server)
  })

  async function list(url, as = users.catalogueUser) {
    const response = await send({ method: 'GET', url, as })
    await expectResponseToMatchOpenApi(response, LIST)
    return response
  }

  async function changeDataAsset(identifier, fields) {
    await server.db
      .collection(collectionNames.dataAssets)
      .updateOne({ identifier }, { $set: fields })
  }

  describe('journey 1, criterion 1: find published and deprecated data assets', () => {
    test('lists only published and deprecated data assets, 10 a page by title, with the total, facets and the filters applied', async () => {
      const response = await list(LIST_ADDRESS)
      const body = bodyOf(response)

      expect(response.statusCode).toBe(200)
      expect(response.headers['cache-control']).toBe('no-store')
      expect(titlesOf(response)).toEqual(visibleSearchTitles.slice(0, 10))
      expect(body.meta.total).toBe(12)
      expect(body.meta.page).toEqual({ number: 1, size: 10, totalPages: 2 })
      expect(body.meta.appliedFilters).toEqual({})
      expect(Object.keys(body.meta.facets)).toEqual([
        'dataAssetType',
        'domain',
        'category',
        'organisation',
        'deliveryGroup'
      ])
      expect(body).not.toHaveProperty('included')
    })

    test('gives each data asset as a summary, with its 5 links', async () => {
      const response = await list(listAddress({ 'page[size]': '1' }))
      const [first] = bodyOf(response).data

      expect(first).toEqual({
        type: 'dataAssets',
        id: 'DA1111E',
        attributes: {
          titleName: 'Animal Deaths',
          description:
            'Deaths of cattle, sheep and pigs in Scotland, with the date and the reason where it is known.',
          modificationDate: '2026-10-31',
          metadataDate: '2026-10-31'
        },
        relationships: {
          dataAssetType: {
            data: { type: 'dataAssetTypes', id: 'TRANSACTIONAL_DATA' }
          },
          domain: { data: { type: 'domains', id: 'ANIMAL' } },
          organisation: {
            data: { type: 'organisations', id: ids.organisations.scottish }
          },
          deliveryGroup: { data: null },
          publicationState: {
            data: { type: 'publicationStates', id: 'PUBLISHED' }
          }
        },
        links: { self: '/v1/data-assets/DA1111E' },
        meta: {
          systemCreatedDateTime: '2026-11-01T09:00:00.000Z',
          systemUpdatedDateTime: '2026-11-01T09:00:00.000Z',
          systemRevisionNumber: 1
        }
      })
    })

    test('Browse by domain: counts the visible data assets in each domain, by name', async () => {
      const { facets } = bodyOf(await list(LIST_ADDRESS)).meta

      expect(countsOf(facets.domain)).toEqual([
        ['Address', 1],
        ['Animal', 3],
        ['Disease & Testing', 1],
        ['Holding', 3],
        ['Operational Intelligence', 1],
        ['Reference Data', 2],
        ['Restrictions & Markers', 1]
      ])
      expect(facets.domain[0]).toEqual({
        value: 'ADDRESS',
        name: 'Address',
        count: 1
      })
    })

    test('Browse by organisation: counts deprecated data assets but not retired ones, and leaves out organisations that own none', async () => {
      const { facets } = bodyOf(await list(LIST_ADDRESS)).meta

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
    })

    test('Recently updated: the 5 most recently modified visible data assets, newest first', async () => {
      const response = await list(
        listAddress({ sort: '-modificationDate', 'page[size]': '5' })
      )

      expect(
        bodyOf(response).data.map(({ attributes }) => [
          attributes.titleName,
          attributes.modificationDate
        ])
      ).toEqual([
        ['Animal Deaths', '2026-10-31'],
        ['Bovine TB Test Results', '2026-10-30'],
        ['Animal Movement', '2026-10-28'],
        ['Livestock Keeper', '2026-10-24'],
        ['Livestock Holding', '2026-10-21']
      ])
    })

    test('lists data assets updated on the same day in title order', async () => {
      await changeDataAsset('DA1111F', {
        modificationDate: new Date('2026-10-31T00:00:00.000Z')
      })

      const response = await list(
        listAddress({ sort: '-modificationDate', 'page[size]': '2' })
      )

      expect(titlesOf(response)).toEqual([
        'Animal Deaths',
        'Livestock Movement Statistics'
      ])
    })

    test('sorts by several fields, then by title', async () => {
      const response = await list(
        listAddress({ sort: '-metadataDate,titleName', 'page[size]': '3' })
      )

      expect(titlesOf(response)).toEqual([
        'Animal Deaths',
        'Bovine TB Test Results',
        'Animal Movement'
      ])
    })
  })

  describe('journey 1, criterion 5: draft and retired data assets are never found', () => {
    test('never appear in results, counts, facets or "Recently updated", even when updated most recently', async () => {
      const newest = new Date('2026-11-30T00:00:00.000Z')
      await changeDataAsset('DA11112', {
        domainCode: 'ASSURANCE',
        modificationDate: newest
      })
      await changeDataAsset('DA11116', {
        categoryCodes: ['ANIMAL_IDENTIFICATION'],
        modificationDate: newest
      })

      const everything = bodyOf(
        await list(listAddress({ 'page[size]': '100' }))
      )
      const recent = await list(
        listAddress({ sort: '-modificationDate', 'page[size]': '5' })
      )

      expect(everything.meta.total).toBe(12)
      expect(everything.data.map(({ id }) => id)).not.toContain('DA11112')
      expect(everything.data.map(({ id }) => id)).not.toContain('DA11116')
      expect(titlesOf(recent)[0]).toBe('Animal Deaths')
      expect(
        everything.meta.facets.domain.map(({ value }) => value)
      ).not.toContain('ASSURANCE')
      expect(
        everything.meta.facets.category.map(({ value }) => value)
      ).not.toContain('ANIMAL_IDENTIFICATION')
    })

    test.each(['Animal Identity', 'Old Holdings'])(
      'searching for "%s" finds nothing and counts nothing',
      async (terms) => {
        const { data, meta } = bodyOf(await list(searchFor(terms)))

        expect(data).toEqual([])
        expect(meta.total).toBe(0)
        expect(meta.facets).toEqual({
          dataAssetType: [],
          domain: [],
          category: [],
          organisation: [],
          deliveryGroup: []
        })
      }
    )

    test('a catalogue administrator searching sees what every catalogue user sees', async () => {
      const response = await list(LIST_ADDRESS, users.administrator)

      expect(bodyOf(response).meta.total).toBe(12)
    })

    test('a deprecated data asset is found, with its publication state', async () => {
      const response = await list(searchFor('keeper'))
      const [keeper] = bodyOf(response).data

      expect(titlesOf(response).slice(0, 2)).toEqual([
        'Keeper',
        'Livestock Keeper'
      ])
      expect(keeper.relationships.publicationState.data.id).toBe('DEPRECATED')
    })
  })

  describe('journey 1, criterion 2: search words', () => {
    test('searching "Animal Movement" shows Animal Movement first', async () => {
      const response = await list(searchFor('Animal Movement'))

      expect(titlesOf(response)[0]).toBe('Animal Movement')
      expect(bodyOf(response).meta.appliedFilters).toEqual({
        search: 'Animal Movement'
      })
    })

    test('"old" finds nothing: words match only at their start, and retired data assets are hidden', async () => {
      const response = await list(searchFor('old'))

      expect(bodyOf(response).data).toEqual([])
      expect(bodyOf(response).meta.total).toBe(0)
    })

    test('"move" finds "movement" at the start of a word', async () => {
      const response = await list(searchFor('move'))

      expect(titlesOf(response).slice(0, 3)).toEqual([
        'Animal Movement',
        'Livestock Movement Statistics',
        'Movement Restrictions'
      ])
    })

    test('"cattle unicorn" finds nothing, because every word must match', async () => {
      expect(bodyOf(await list(searchFor('cattle unicorn'))).meta.total).toBe(0)
      expect(titlesOf(await list(searchFor('animal deaths')))).toEqual([
        'Animal Deaths'
      ])
    })

    test('"cattle" finds 5: title matches, then keyword matches, then the rest, each by title', async () => {
      expect(titlesOf(await list(searchFor('cattle')))).toEqual([
        'Animal Movement',
        'Bovine TB Test Results',
        'Animal Deaths',
        'Animal Registrations',
        'Breed Reference Data'
      ])
    })

    test('ranks title matches first, then keyword matches, then description matches', async () => {
      expect(titlesOf(await list(searchFor('holding')))).toEqual([
        'Holding Address',
        'Livestock Holding',
        'Animal Movement',
        'Keeper',
        'Livestock Keeper',
        'Bovine TB Test Results',
        'Movement Restrictions'
      ])
    })

    test('the Welsh keyword "gwartheg" finds Animal Movement', async () => {
      expect(titlesOf(await list(searchFor('gwartheg')))).toEqual([
        'Animal Movement'
      ])
    })

    test('finds a data asset by a word in its description', async () => {
      expect(titlesOf(await list(searchFor('tuberculosis')))).toEqual([
        'Bovine TB Test Results'
      ])
    })

    test('ignores case, punctuation and extra spaces, with no error', async () => {
      expect(titlesOf(await list(searchFor('BREED')))).toEqual([
        'Breed Reference Data'
      ])
      expect(titlesOf(await list(searchFor('cattle, sheep')))).toEqual([
        'Animal Deaths',
        'Animal Movement',
        'Animal Registrations',
        'Breed Reference Data'
      ])
      expect(titlesOf(await list(searchFor('Bovine TB.')))).toEqual([
        'Bovine TB Test Results'
      ])
      expect(
        bodyOf(await list(searchFor('   animal    deaths  '))).meta
          .appliedFilters
      ).toEqual({ search: 'animal deaths' })
    })

    test.each([
      ['movement.*', 'movement'],
      ['(animal', 'animal'],
      ['[a-z]+', 'a z'],
      ['^holding$', 'holding'],
      [String.raw`\d+ {$where: 1}`, 'd 1 where']
    ])(
      'treats the regular expression characters in "%s" as plain text',
      async (terms, sameAs) => {
        const response = await list(searchFor(terms))

        expect(response.statusCode).toBe(200)
        expect(titlesOf(response)).toEqual(
          titlesOf(await list(searchFor(sameAs)))
        )
      }
    )

    test.each(['', '!!!', '   '])(
      'no words, or only "%s": every data asset, by title',
      async (terms) => {
        const response = await list(searchFor(terms))

        expect(titlesOf(response)).toEqual(visibleSearchTitles.slice(0, 10))
        expect(bodyOf(response).meta.total).toBe(12)
      }
    )

    test.each(['W\u030A', 'J\u030C'])(
      'searches for a capital letter and a mark that lower-case into another letter (%j)',
      async (terms) => {
        const response = await list(searchFor(terms))

        expect(response.statusCode).toBe(200)
        expect(bodyOf(response).meta.total).toBe(0)
      }
    )

    test('matches accented letters however they are typed', async () => {
      await changeDataAsset('DA11111', {
        titleName: 'Symudiadau Dŵr',
        ...searchWordsOf({
          titleName: 'Symudiadau Dŵr',
          description: 'Example'
        })
      })

      expect(titlesOf(await list(searchFor('dw\u0302r')))).toEqual([
        'Symudiadau Dŵr'
      ])
    })
  })

  describe('journey 1, criterion 8: search words that are too long', () => {
    test('101 characters: 400 SEARCH_TERMS_TOO_LONG, pointing at the search words', async () => {
      const response = await list(searchFor('a'.repeat(101)))

      expect(response.statusCode).toBe(400)
      expect(bodyOf(response).errors).toEqual([
        {
          status: '400',
          code: SEARCH_TERMS_TOO_LONG,
          title: 'Search terms too long',
          detail: 'Search terms must be 100 characters or fewer',
          source: { parameter: 'filter[search]' }
        }
      ])
    })

    test('exactly 100 characters, or 100 with extra spaces, gives no error', async () => {
      expect((await list(searchFor('a'.repeat(100)))).statusCode).toBe(200)
      expect(
        (await list(searchFor(`  ${'a'.repeat(50)}   ${'b'.repeat(49)}  `)))
          .statusCode
      ).toBe(200)
    })

    test('counts characters, not the code units they are stored in', async () => {
      expect((await list(searchFor('🐄'.repeat(100)))).statusCode).toBe(200)
      expect(codesOf(await list(searchFor('🐄'.repeat(101))))).toEqual([
        SEARCH_TERMS_TOO_LONG
      ])
    })

    test('more than 400 characters as sent is too long, even if it is mostly spaces', async () => {
      expect(codesOf(await list(searchFor(`a${' '.repeat(400)}`)))).toEqual([
        SEARCH_TERMS_TOO_LONG
      ])
    })
  })

  describe('journey 1, criterion 3: filters', () => {
    test('ticking "Reference Data" shows 2 data assets, and says the filter was applied', async () => {
      const response = await list(
        listAddress({ 'filter[dataAssetType]': 'REFERENCE_DATA' })
      )

      expect(titlesOf(response)).toEqual([
        'Breed Reference Data',
        'Species Reference Data'
      ])
      expect(bodyOf(response).meta.appliedFilters).toEqual({
        dataAssetType: ['REFERENCE_DATA']
      })
    })

    test('2 data asset types: data assets of either type', async () => {
      const response = await list(
        listAddress({
          'filter[dataAssetType]': 'REFERENCE_DATA,ANALYTICAL_DATA'
        })
      )

      expect(titlesOf(response)).toEqual([
        'Breed Reference Data',
        'Livestock Movement Statistics',
        'Species Reference Data'
      ])
    })

    test('a type and a domain: data assets that are both', async () => {
      const response = await list(
        listAddress({
          'filter[dataAssetType]': 'MASTER_DATA',
          'filter[domain]': 'HOLDING'
        })
      )

      expect(titlesOf(response)).toEqual([
        'Keeper',
        'Livestock Holding',
        'Livestock Keeper'
      ])
    })

    test('combines filters with search words', async () => {
      const response = await list(
        searchFor('movement', { 'filter[dataAssetType]': 'TRANSACTIONAL_DATA' })
      )

      expect(titlesOf(response)).toEqual([
        'Animal Movement',
        'Movement Restrictions'
      ])
      expect(bodyOf(response).meta.appliedFilters).toEqual({
        search: 'movement',
        dataAssetType: ['TRANSACTIONAL_DATA']
      })
    })

    test('S07: Browse Data Assets by Delivery Group across owning Organisations', async () => {
      const response = await list(
        listAddress({
          'filter[deliveryGroup]': ids.deliveryGroups.animalAndPlant
        })
      )
      const owners = new Set(
        bodyOf(response).data.map(
          ({ relationships }) => relationships.organisation.data.id
        )
      )

      expect(titlesOf(response)).toEqual([
        'Animal Movement',
        'Bovine TB Test Results',
        'Livestock Holding'
      ])
      expect(owners).toEqual(
        new Set([ids.organisations.animalHealth, ids.organisations.payments])
      )
    })

    test('S09: Browse Data Assets by Domain', async () => {
      expect(
        titlesOf(await list(listAddress({ 'filter[domain]': 'ADDRESS' })))
      ).toEqual(['Holding Address'])
      expect(
        titlesOf(
          await list(
            listAddress({
              'filter[domain]': 'ADDRESS,OPERATIONAL_INTELLIGENCE'
            })
          )
        )
      ).toEqual(['Holding Address', 'Livestock Movement Statistics'])
    })

    test('filters by category and by owning organisation', async () => {
      expect(
        titlesOf(await list(listAddress({ 'filter[category]': 'BREEDS' })))
      ).toEqual(['Breed Reference Data'])
      expect(
        titlesOf(
          await list(
            listAddress({ 'filter[organisation]': ids.organisations.welsh })
          )
        )
      ).toEqual(['Animal Registrations'])
    })

    test('counts each filter’s values alongside the search words and the other filters, but not its own', async () => {
      const filtered = bodyOf(
        await list(listAddress({ 'filter[domain]': 'HOLDING' }))
      ).meta.facets
      const everything = bodyOf(await list(LIST_ADDRESS)).meta.facets
      const searched = bodyOf(await list(searchFor('movement'))).meta.facets

      expect(countsOf(filtered.dataAssetType)).toEqual([['Master Data', 3]])
      expect(filtered.domain).toEqual(everything.domain)
      expect(countsOf(searched.dataAssetType)).toEqual([
        ['Analytical Data', 1],
        ['Transactional Data', 2]
      ])
    })

    test('a filter with no values has an empty facet', async () => {
      const { facets } = bodyOf(await list(searchFor('deaths'))).meta

      expect(facets.deliveryGroup).toEqual([])
      expect(countsOf(facets.organisation)).toEqual([
        ['Example Scottish Body', 1]
      ])
    })
  })

  describe('journey 1, criterion 9: values the service does not know', () => {
    test('ignores filter values that are not known codes or IDs, and shows what was applied', async () => {
      const response = await list(
        listAddress({
          'filter[dataAssetType]': 'MASTER_DATA,WEATHER',
          'filter[domain]': 'UNKNOWN_DOMAIN',
          'filter[organisation]': UNKNOWN_ID,
          'filter[deliveryGroup]': UNKNOWN_ID
        })
      )

      expect(bodyOf(response).meta.appliedFilters).toEqual({
        dataAssetType: ['MASTER_DATA']
      })
      expect(bodyOf(response).meta.total).toBe(4)
    })

    test('ignores a repeated filter value', async () => {
      const response = await list(
        listAddress({ 'filter[dataAssetType]': 'MASTER_DATA,MASTER_DATA' })
      )

      expect(bodyOf(response).meta.appliedFilters).toEqual({
        dataAssetType: ['MASTER_DATA']
      })
    })

    test.each([['0'], ['-1'], ['two'], ['1.5'], [''], ['1e400']])(
      'a page number that is not a whole number from 1 ("%s") gets 400 INVALID_QUERY_PARAMETER',
      async (pageNumber) => {
        const response = await list(listAddress({ 'page[number]': pageNumber }))

        expect(response.statusCode).toBe(400)
        expect(bodyOf(response).errors).toEqual([
          expect.objectContaining({
            code: INVALID_QUERY_PARAMETER,
            source: { parameter: 'page[number]' }
          })
        ])
      }
    )

    test.each([['0'], ['101'], ['ten']])(
      'a page size that is not a whole number from 1 to 100 ("%s") gets 400 INVALID_QUERY_PARAMETER',
      async (pageSize) => {
        const response = await list(listAddress({ 'page[size]': pageSize }))

        expect(codesOf(response)).toEqual([INVALID_QUERY_PARAMETER])
      }
    )

    test.each([['3'], ['9999999']])(
      'page %s, past the last, has no data assets but gives the total',
      async (pageNumber) => {
        const response = await list(listAddress({ 'page[number]': pageNumber }))
        const body = bodyOf(response)

        expect(body.data).toEqual([])
        expect(body.meta.total).toBe(12)
        expect(body.meta.page.totalPages).toBe(2)
        expect(body.links.last).toBe(
          '/v1/data-assets?page%5Bnumber%5D=2&page%5Bsize%5D=10'
        )
      }
    )

    test('page 2 of everything: 2 data assets, a previous page and no next', async () => {
      const response = await list(listAddress({ 'page[number]': '2' }))
      const { links } = bodyOf(response)

      expect(titlesOf(response)).toEqual([
        'Movement Restrictions',
        'Species Reference Data'
      ])
      expect(links.prev).toBe(
        '/v1/data-assets?page%5Bnumber%5D=1&page%5Bsize%5D=10'
      )
      expect(links.next).toBeNull()
    })

    test('nothing found: no data assets, a total of 0 and 1 page', async () => {
      const body = bodyOf(await list(searchFor('unicorn')))

      expect(body.data).toEqual([])
      expect(body.meta.total).toBe(0)
      expect(body.links.next).toBeNull()
      expect(body.links.last).toBe(
        '/v1/data-assets?filter%5Bsearch%5D=unicorn&page%5Bnumber%5D=1&page%5Bsize%5D=10'
      )
    })

    test('each page link keeps the search words and filters as sent', async () => {
      const { links } = bodyOf(
        await list(
          searchFor('holding', {
            'filter[domain]': 'HOLDING,ADDRESS',
            'page[size]': '2'
          })
        )
      )

      expect(links.next).toBe(
        '/v1/data-assets?filter%5Bsearch%5D=holding&filter%5Bdomain%5D=HOLDING%2CADDRESS&page%5Bnumber%5D=2&page%5Bsize%5D=2'
      )
    })

    test.each([
      ['an unknown query parameter', 'q=cattle'],
      ['an unknown filter', 'filter%5Bcolour%5D=RED'],
      ['a nested filter', 'filter%5Bdomain%5D%5Bcode%5D=ANIMAL'],
      ['a filter sent twice', 'filter%5Bsearch%5D=a&filter%5Bsearch%5D=b'],
      ['a code that is not a code', 'filter%5Bdomain%5D=DROP%20TABLE'],
      ['an ID that is not an ID', 'filter%5Borganisation%5D=example'],
      ['an empty filter', 'filter%5Bdomain%5D='],
      ['__proto__', '__proto__%5Bdomain%5D=ANIMAL'],
      ['a $-prefixed parameter', '%24where=1'],
      ['an unknown sort', 'sort=identifier'],
      ['a sort the wrong way', 'sort=-titleName'],
      ['an include that is not offered', 'include=creator'],
      ['filter[managed] other than true', `filter%5Bmanaged%5D=false`]
    ])('%s gets 400 INVALID_QUERY_PARAMETER', async (_scenario, query) => {
      const response = await list(`${LIST_ADDRESS}?${query}`)

      expect(response.statusCode).toBe(400)
      expect(codesOf(response)).toEqual([INVALID_QUERY_PARAMETER])
    })

    test('more than 50 codes in a filter gets 400 INVALID_QUERY_PARAMETER', async () => {
      const codes = Array.from(
        { length: 51 },
        (_value, index) => `CODE_${index}`
      )
      const response = await list(
        listAddress({ 'filter[domain]': codes.join(',') })
      )

      expect(codesOf(response)).toEqual([INVALID_QUERY_PARAMETER])
      expect(
        (
          await list(
            listAddress({ 'filter[domain]': codes.slice(1).join(',') })
          )
        ).statusCode
      ).toBe(200)
    })

    test('more than 50 organisations gets 400 INVALID_QUERY_PARAMETER', async () => {
      const response = await list(
        listAddress({
          'filter[organisation]': Array.from(
            { length: 51 },
            () => UNKNOWN_ID
          ).join(',')
        })
      )

      expect(codesOf(response)).toEqual([INVALID_QUERY_PARAMETER])
    })
  })

  describe('include', () => {
    test('includes each page’s owning organisations and delivery groups, each once', async () => {
      const response = await list(
        listAddress({
          'filter[deliveryGroup]': ids.deliveryGroups.animalAndPlant,
          include: 'organisation,deliveryGroup'
        })
      )
      const included = bodyOf(response).included

      expect(
        included.map(({ type, attributes }) => [type, attributes.name]).sort()
      ).toEqual([
        ['deliveryGroups', 'Animal and Plant Delivery Group'],
        ['organisations', 'Example Animal Health Agency'],
        ['organisations', 'Example Payments Agency']
      ])
    })

    test('includes only what is asked for', async () => {
      const response = await list(
        listAddress({ 'filter[domain]': 'ADDRESS', include: 'deliveryGroup' })
      )

      expect(
        bodyOf(response).included.map(({ type, id }) => [type, id])
      ).toEqual([['deliveryGroups', ids.deliveryGroups.farming]])

      const organisations = await list(
        listAddress({ 'filter[domain]': 'ADDRESS', include: 'organisation' })
      )

      expect(
        bodyOf(organisations).included.map(({ type, id }) => [type, id])
      ).toEqual([['organisations', ids.organisations.payments]])
    })

    test('includes nothing for a page with no data assets', async () => {
      const response = await list(
        searchFor('unicorn', { include: 'deliveryGroup,organisation' })
      )

      expect(bodyOf(response).included).toEqual([])
    })
  })

  describe('journey 3: Your data assets (filter[managed]=true)', () => {
    test('a data steward gets every data asset they are a current Data Steward of, in any state, drafts first, with no facets', async () => {
      const response = await list(`${LIST_ADDRESS}?${MANAGED}`, users.steward)
      const body = bodyOf(response)

      expect(titlesOf(response)).toEqual([
        'Animal Identity',
        'Animal Movement',
        'Old Holdings'
      ])
      expect(body.data.map(({ id }) => id)).toEqual([
        'DA11112',
        'DA11111',
        'DA11116'
      ])
      expect(body.meta.appliedFilters).toEqual({ managed: true })
      expect(body.meta).not.toHaveProperty('facets')
      expect(body.links.self).toBe(
        '/v1/data-assets?filter%5Bmanaged%5D=true&page%5Bnumber%5D=1&page%5Bsize%5D=10'
      )
    })

    test('a catalogue administrator gets every data asset, drafts first, then by title', async () => {
      const response = await list(
        `${LIST_ADDRESS}?${MANAGED}&page%5Bsize%5D=100`,
        users.administrator
      )

      expect(bodyOf(response).meta.total).toBe(14)
      expect(titlesOf(response)).toEqual([
        'Animal Identity',
        ...[...visibleSearchTitles, 'Old Holdings'].sort((first, second) =>
          first.localeCompare(second, 'en-GB')
        )
      ])
    })

    test('a catalogue administrator who also holds DataSteward gets every data asset', async () => {
      const response = await list(
        `${LIST_ADDRESS}?${MANAGED}`,
        users.administratorAndSteward
      )

      expect(bodyOf(response).meta.total).toBe(14)
    })

    test('a data steward who manages none, or is not a registered person, gets an empty list', async () => {
      for (const as of [users.owner, users.unregisteredSteward]) {
        const response = await list(`${LIST_ADDRESS}?${MANAGED}`, as)

        expect(bodyOf(response).data).toEqual([])
        expect(bodyOf(response).meta.total).toBe(0)
      }
    })

    test('narrows by publication state, ignoring a state the service does not know', async () => {
      const drafts = await list(
        `${LIST_ADDRESS}?${MANAGED}&filter%5BpublicationState%5D=DRAFT,ARCHIVED`,
        users.steward
      )

      expect(titlesOf(drafts)).toEqual(['Animal Identity'])
      expect(bodyOf(drafts).meta.appliedFilters).toEqual({
        managed: true,
        publicationState: ['DRAFT']
      })
    })

    test('narrows by search words and filters, and sorts as asked', async () => {
      const response = await list(
        `${LIST_ADDRESS}?${MANAGED}&filter%5Bsearch%5D=animal&sort=-modificationDate`,
        users.steward
      )

      expect(titlesOf(response)).toEqual(['Animal Movement', 'Animal Identity'])
    })

    test('a catalogue user gets 403 FORBIDDEN, as the contract says', async () => {
      const response = await list(`${LIST_ADDRESS}?${MANAGED}`)

      expect(response.statusCode).toBe(403)
      expect(codesOf(response)).toEqual(['FORBIDDEN'])
    })

    test('filter[publicationState] without filter[managed]=true gets 400 INVALID_QUERY_PARAMETER', async () => {
      const response = await list(
        listAddress({ 'filter[publicationState]': 'DRAFT' }),
        users.administrator
      )

      expect(response.statusCode).toBe(400)
      expect(bodyOf(response).errors).toEqual([
        expect.objectContaining({
          code: INVALID_QUERY_PARAMETER,
          source: { parameter: 'filter[publicationState]' }
        })
      ])
    })
  })

  describe('authorisation', () => {
    test('refuses a request with no token with 401', async () => {
      const response = await list(LIST_ADDRESS, null)

      expect(response.statusCode).toBe(401)
    })

    test.each([
      ['no catalogue role', { ...users.catalogueUser, roles: [] }],
      ['only the DataOwner role', users.dataOwnerOnly]
    ])('refuses a user with %s with 403 FORBIDDEN', async (_scenario, as) => {
      const response = await list(LIST_ADDRESS, as)

      expect(response.statusCode).toBe(403)
      expect(codesOf(response)).toEqual(['FORBIDDEN'])
    })

    test.each([
      ['a catalogue user', users.catalogueUser],
      ['a data steward', users.steward],
      ['a catalogue administrator', users.administrator]
    ])('%s can search', async (_scenario, as) => {
      expect((await list(searchFor('cattle'), as)).statusCode).toBe(200)
    })
  })

  describe('logging', () => {
    test('a search MongoDB gives up on gets 500 UNEXPECTED, and the log says which failure it was, never the search words', async () => {
      const lines = captureStdout()
      const timedOut = new MongoServerError({
        code: 50,
        codeName: 'MaxTimeMSExpired',
        errmsg: 'operation exceeded time limit for distinctive-example-words'
      })
      vi.spyOn(
        server.db.collection(collectionNames.dataAssets).constructor.prototype,
        'aggregate'
      ).mockImplementation(() => {
        throw timedOut
      })

      const response = await list(searchFor('distinctive-example-words'))

      expect(response.statusCode).toBe(500)
      expect(codesOf(response)).toEqual(['UNEXPECTED'])
      expect(logLinesIn(lines, 'Unexpected error')).toEqual([
        expect.objectContaining({
          'log.level': 'error',
          error: expect.objectContaining({
            type: 'MongoServerError',
            code: '50'
          })
        })
      ])
      expect(lines.join('\n')).not.toContain('distinctive')
      expect(response.payload).not.toContain('distinctive')
    })

    test('logs the route’s path template, never the search words', async () => {
      const lines = captureStdout()

      await list(searchFor('distinctive-example-words'))

      const [logged] = logLinesIn(lines, 'Request completed')
      expect(logged.url).toEqual({ path: LIST_ADDRESS })
      expect(lines.join('\n')).not.toContain('distinctive')
    })
  })
})

describe('#data assets: search rate limit', () => {
  let server
  let send

  beforeAll(async () => {
    ;({ server } = await startDataAssetServer({
      RATE_LIMIT_SEARCHES_PER_MINUTE: '2'
    }))
    send = sender(server)
  })

  afterAll(async () => {
    await stopDataAssetServer(server)
  })

  test('a user who searches too often gets 429 TOO_MANY_REQUESTS with Retry-After, and others still can', async () => {
    const search = (as) => send({ method: 'GET', url: LIST_ADDRESS, as })

    await search(users.catalogueUser)
    await search(users.catalogueUser)
    const refused = await search(users.catalogueUser)
    const other = await search(users.steward)

    expect(refused.statusCode).toBe(429)
    expect(JSON.parse(refused.payload).errors[0].code).toBe('TOO_MANY_REQUESTS')
    expect(Number(refused.headers['retry-after'])).toBeGreaterThan(0)
    await expectResponseToMatchOpenApi(refused, LIST)
    expect(other.statusCode).toBe(200)
  })
})
