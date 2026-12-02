import { sortOrder } from '#/common/constants/database.js'
import { CODE_PATTERN } from '#/common/constants/patterns.js'
import { collectionNames } from '#/database/collection-names.js'
import { VISIBLE_PUBLICATION_STATES } from '#/domain/permissions.js'
import {
  MAX_SEARCH_TERMS_LENGTH,
  SEARCH_LOCALE,
  wordStartPattern,
  wordsOf
} from '#/domain/search-words.js'
import {
  governanceRoles,
  publicationStates
} from '#/reference-data/internal-codes.js'
import { toDataAsset } from '#/repositories/data-asset-documents.js'
import { idFromText, idToText } from '#/repositories/ids.js'
import {
  caseInsensitiveQueryOptions,
  queryOptions
} from '#/repositories/query-options.js'
import {
  SHOWN_SYSTEM_FIELDS,
  shownFieldsProjection
} from '#/repositories/shown-fields.js'

// Searching and browsing data assets, and the manage list (rules, sections
// 9 and 10; BD9). Search words are matched in MongoDB against the words
// each data asset was saved with (`systemSearchWords`, which is indexed),
// as anchored, escaped prefix patterns, so no user text ever reaches a
// regular expression or a query operator. Results are sorted by title with
// the case-insensitive collation, which titles are unique under.

const { ascending, descending } = sortOrder

// What a data asset in a list shows: its summary (API, section 4.4)
const SUMMARY_FIELDS = shownFieldsProjection([
  'identifier',
  'titleName',
  'description',
  'modificationDate',
  'metadataDate',
  'nextReviewDate',
  'dataAssetTypeCode',
  'domainCode',
  'organisationId',
  'deliveryGroupId',
  'publicationStateCode',
  ...SHOWN_SYSTEM_FIELDS
])

// Each filter the API offers: the field it narrows, whether that field
// holds codes or internal IDs, and for a facet where its names are
const CODES = 'codes'
const IDS = 'ids'
const FILTERS = Object.freeze({
  dataAssetType: {
    field: 'dataAssetTypeCode',
    holds: CODES,
    namesFrom: collectionNames.dataAssetTypes
  },
  domain: {
    field: 'domainCode',
    holds: CODES,
    namesFrom: collectionNames.domains
  },
  category: {
    field: 'categoryCodes',
    holds: CODES,
    namesFrom: collectionNames.categories,
    isList: true
  },
  organisation: {
    field: 'organisationId',
    holds: IDS,
    namesFrom: collectionNames.organisations
  },
  deliveryGroup: {
    field: 'deliveryGroupId',
    holds: IDS,
    namesFrom: collectionNames.deliveryGroups
  },
  // Only for the manage list, so it has no facet
  publicationState: { field: 'publicationStateCode', holds: CODES }
})

/** The filters that have facets, in the order the API gives them. */
export const FACET_NAMES = Object.freeze(
  Object.keys(FILTERS).filter((name) => FILTERS[name].namesFrom)
)

// What `sort` can ask for (API, section 4.4)
const SORT_KEYS = Object.freeze({
  titleName: { titleName: ascending },
  '-modificationDate': { modificationDate: descending },
  '-metadataDate': { metadataDate: descending }
})

/** The values `sort` can hold, separated by commas. */
export const SORT_VALUES = Object.freeze(Object.keys(SORT_KEYS))

// Fields the sort adds, which are never shown
const RANK = 'searchRank'
const DRAFTS_FIRST = 'draftsFirst'

// Ranks: title matches every word, then keywords do, then the rest
const rank = Object.freeze({ title: 0, keywords: 1, rest: 2 })
// The manage list's order: drafts, then every other state
const draftOrder = Object.freeze({ draft: 0, other: 1 })

// Search terms are at most 100 characters, and each word but the last is
// followed by a space, so they have at most this many words
const SHORTEST_WORD_AND_SPACE = 2
const MAX_SEARCH_WORDS = Math.ceil(
  MAX_SEARCH_TERMS_LENGTH / SHORTEST_WORD_AND_SPACE
)

function dataAssets(db) {
  return db.collection(collectionNames.dataAssets)
}

/**
 * @typedef {object} DataAssetSearch
 * @property {string[]} words the search words, each one of `wordsOf`'s
 * @property {Partial<Record<keyof typeof FILTERS, string[]>>} filters each
 *   filter's known codes or internal IDs as text. A filter with none
 *   isn't applied
 * @property {{ visible: true } | { every: true } | { dataStewardPersonId: string, today: Date } | { none: true }} among
 *   which data assets: those everyone can see, or those the user manages
 *   (`managedDataAssetsOf`) on the day
 */

function assertWords(words) {
  const isWord = (word) => {
    const [only, ...others] = wordsOf(String(word))
    return only === word && others.length === 0
  }

  if (
    !Array.isArray(words) ||
    words.length > MAX_SEARCH_WORDS ||
    !words.every(isWord)
  ) {
    throw new TypeError('Search words are words from wordsOf')
  }
}

function assertCode(code) {
  if (typeof code !== 'string' || !CODE_PATTERN.test(code)) {
    throw new TypeError('A filter code is text, such as ANIMAL')
  }
  return code
}

// Each filter's values as stored. Codes are checked and IDs converted, so
// only codes and internal IDs reach the query
function storedFilterValues(filters) {
  return Object.entries(filters)
    .filter(([, values]) => values !== undefined && values.length > 0)
    .map(([name, values]) => {
      const filter = FILTERS[name]

      if (!filter || !Array.isArray(values)) {
        throw new TypeError(`${name} is not a data asset filter`)
      }

      const convert = filter.holds === IDS ? idFromText : assertCode
      return [name, values.map(convert)]
    })
}

function filterConditions(storedFilters, exceptName) {
  return storedFilters
    .filter(([name]) => name !== exceptName)
    .map(([name, values]) => ({ [FILTERS[name].field]: { $in: values } }))
}

// The current Data Steward assignment that makes a data steward manage a
// data asset, as `isCurrentDataSteward` decides: never withdrawn, started
// on or before the day, and not ended before it
function currentDataStewardOf({ dataStewardPersonId, today }) {
  if (!(today instanceof Date)) {
    throw new TypeError("The manage list needs today's date")
  }

  return {
    governanceAssignments: {
      $elemMatch: {
        personId: idFromText(dataStewardPersonId),
        governanceRoleCode: governanceRoles.dataSteward,
        withdrawnFlag: { $ne: true },
        effectiveFromDate: { $lte: today },
        $or: [{ effectiveToDate: null }, { effectiveToDate: { $gte: today } }]
      }
    }
  }
}

function amongCondition(among) {
  if (among.visible === true) {
    return {
      publicationStateCode: { $in: [...VISIBLE_PUBLICATION_STATES] }
    }
  }

  if (among.every === true) {
    return {}
  }

  if (typeof among.dataStewardPersonId === 'string') {
    return currentDataStewardOf(among)
  }

  throw new TypeError('A search is among visible or managed data assets')
}

function wordConditions(words) {
  return words.map((word) => ({
    systemSearchWords: { $regex: wordStartPattern(word) }
  }))
}

function allOf(conditions) {
  return conditions.length === 0 ? {} : { $and: conditions }
}

// Whether every search word starts a word in this list of the data asset's
// words
function everyWordStartsOneOf(field, words) {
  return {
    $and: words.map((word) => ({
      $anyElementTrue: [
        {
          $map: {
            input: { $ifNull: [`$${field}`, []] },
            as: 'word',
            in: {
              $regexMatch: { input: '$$word', regex: wordStartPattern(word) }
            }
          }
        }
      ]
    }))
  }
}

function rankStage(words) {
  return {
    $addFields: {
      [RANK]: {
        $switch: {
          branches: [
            {
              case: everyWordStartsOneOf('systemSearchTitleWords', words),
              then: rank.title
            },
            {
              case: everyWordStartsOneOf('systemSearchKeywordWords', words),
              then: rank.keywords
            }
          ],
          default: rank.rest
        }
      }
    }
  }
}

const draftsFirstStage = Object.freeze({
  $addFields: {
    [DRAFTS_FIRST]: {
      $cond: [
        { $eq: ['$publicationStateCode', publicationStates.draft] },
        draftOrder.draft,
        draftOrder.other
      ]
    }
  }
})

function requestedSort(sort) {
  const keys = sort.map((value) => {
    if (!Object.hasOwn(SORT_KEYS, value)) {
      throw new TypeError(`${value} is not a data asset sort`)
    }
    return SORT_KEYS[value]
  })

  return {
    ...Object.fromEntries(keys.flatMap((key) => Object.entries(key))),
    titleName: ascending
  }
}

// The sort, and any stage that works out what it sorts by. Asked for:
// that, then by title. Otherwise, the manage list has drafts first, and a
// search with words is ranked; both then by title (rules, section 10)
function sortStages({ sort, words, among }) {
  if (sort.length > 0) {
    return [{ $sort: requestedSort(sort) }]
  }

  if (among.visible !== true) {
    return [
      draftsFirstStage,
      { $sort: { [DRAFTS_FIRST]: ascending, titleName: ascending } }
    ]
  }

  if (words.length > 0) {
    return [
      rankStage(words),
      { $sort: { [RANK]: ascending, titleName: ascending } }
    ]
  }

  return [{ $sort: { titleName: ascending } }]
}

/**
 * A page of the data assets a search finds, as summaries, and how many it
 * finds. A page past the last is read as empty, without asking MongoDB to
 * skip past every data asset.
 * @param {import('mongodb').Db} db
 * @param {DataAssetSearch & { sort: string[] }} search `sort` holds
 *   `SORT_VALUES`, or none for the default order
 * @param {{ skip: number, limit: number }} page
 * @returns {Promise<{ total: number, dataAssets: object[] }>}
 */
export async function searchDataAssets(db, search, { skip, limit }) {
  const { words, filters, among, sort } = search
  assertWords(words)
  if (!Number.isInteger(skip) || !Number.isInteger(limit)) {
    throw new TypeError('A page is whole numbers')
  }

  if (among.none === true) {
    return { total: 0, dataAssets: [] }
  }

  const match = allOf([
    amongCondition(among),
    ...wordConditions(words),
    ...filterConditions(storedFilterValues(filters))
  ])
  // The same collation as the page, so the total always counts what the
  // pages hold
  const total = await dataAssets(db).countDocuments(
    match,
    caseInsensitiveQueryOptions()
  )

  if (skip >= total) {
    return { total, dataAssets: [] }
  }

  const documents = await dataAssets(db)
    .aggregate(
      [
        { $match: match },
        ...sortStages({ sort, words, among }),
        { $skip: skip },
        { $limit: limit },
        { $project: SUMMARY_FIELDS }
      ],
      caseInsensitiveQueryOptions()
    )
    .toArray()

  return { total, dataAssets: documents.map(toDataAsset) }
}

// The values one facet counts, with their names: the data assets the
// search words and the other filters find, grouped by the facet's field
function facetPipeline(name, storedFilters) {
  const { field, holds, namesFrom, isList } = FILTERS[name]

  return [
    { $match: allOf(filterConditions(storedFilters, name)) },
    ...(isList ? [{ $unwind: `$${field}` }] : []),
    { $group: { _id: `$${field}`, count: { $sum: 1 } } },
    {
      $lookup: {
        from: namesFrom,
        localField: '_id',
        foreignField: holds === IDS ? '_id' : 'code',
        pipeline: [{ $project: { _id: 0, name: 1 } }],
        as: 'named'
      }
    },
    { $project: { _id: 1, count: 1, name: { $first: '$named.name' } } }
  ]
}

const byName = (first, second) =>
  first.name.localeCompare(second.name, SEARCH_LOCALE)

// A value with no name, such as a field with no value, isn't offered
function facetValues(name, groups) {
  const toText = FILTERS[name].holds === IDS ? idToText : String

  return groups
    .filter((group) => typeof group.name === 'string' && group._id !== null)
    .map(({ _id, name: valueName, count }) => ({
      value: toText(_id),
      name: valueName,
      count
    }))
    .sort(byName)
}

/**
 * For each filter, the values the published and deprecated data assets
 * use, by name A to Z, each with how many data assets it would find
 * alongside the search words and the other filters (rules, section 10).
 * A value that would find none is left out. Draft and retired data assets
 * are never counted.
 * @param {import('mongodb').Db} db
 * @param {Omit<DataAssetSearch, 'among'>} search
 * @returns {Promise<Record<string, { value: string, name: string, count: number }[]>>}
 */
export async function countFacets(db, { words, filters }) {
  assertWords(words)

  const storedFilters = storedFilterValues(filters)
  const [counted] = await dataAssets(db)
    .aggregate(
      [
        {
          $match: allOf([
            amongCondition({ visible: true }),
            ...wordConditions(words)
          ])
        },
        {
          $facet: Object.fromEntries(
            FACET_NAMES.map((name) => [
              name,
              facetPipeline(name, storedFilters)
            ])
          )
        }
      ],
      queryOptions()
    )
    .toArray()

  return Object.fromEntries(
    FACET_NAMES.map((name) => [name, facetValues(name, counted[name])])
  )
}
