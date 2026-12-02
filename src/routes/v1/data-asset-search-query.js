import Joi from 'joi'

import { MAX_FILTER_VALUES } from '#/common/constants/limits.js'
import {
  LOWER_CASE_UUID_PATTERN,
  CODE_PATTERN
} from '#/common/constants/patterns.js'
import { collectionNames } from '#/database/collection-names.js'
import { pageQueryParameters } from '#/json-api/pages.js'
import { requestFields } from '#/json-api/request-fields.js'
import { SORT_VALUES } from '#/repositories/data-asset-searches.js'
import { findDeliveryGroups } from '#/repositories/delivery-groups.js'
import { findOrganisations } from '#/repositories/organisations.js'
import { findKnownCodes } from '#/repositories/reference-values.js'

// The query parameters of a search, and what they ask for (API, section
// 4.4; rules, section 10). Each is validated as the OpenAPI document says,
// so anything else gets 400 INVALID_QUERY_PARAMETER. Filter values that are
// well formed but unknown are ignored, as the search page ignores them.

const SEPARATOR = ','
const MANAGED_VALUE = 'true'
// The longest list of codes or IDs a filter takes (the OpenAPI document's
// `CodeList` and `UuidList`), with at most `MAX_FILTER_VALUES` in each
const MAX_CODE_LIST_LENGTH = 2550
const MAX_ID_LIST_LENGTH = 1850
const MAX_SORT_LENGTH = 100
const NOT_A_LIST = 'any.invalid'

/** The query parameters' names. */
export const parameters = Object.freeze({
  search: 'filter[search]',
  managed: 'filter[managed]',
  publicationState: 'filter[publicationState]',
  sort: 'sort',
  include: 'include',
  pageNumber: 'page[number]',
  pageSize: 'page[size]'
})

/** What `include` can ask for: the names of each data asset's records. */
export const INCLUDE_VALUES = Object.freeze([
  'organisation',
  'deliveryGroup',
  'organisation,deliveryGroup',
  'deliveryGroup,organisation'
])

function filterParameter(name) {
  return `filter[${name}]`
}

// Text separated by commas, each part one the rules allow, as a list with
// each value once
function listOf(isAllowed, { maxItems } = {}) {
  return (value, helpers) => {
    const items = value.split(SEPARATOR)
    const tooMany = maxItems !== undefined && items.length > maxItems

    if (tooMany || !items.every(isAllowed)) {
      return helpers.error(NOT_A_LIST)
    }

    return [...new Set(items)]
  }
}

const isCode = (item) => CODE_PATTERN.test(item)
const isId = (item) => LOWER_CASE_UUID_PATTERN.test(item)
const isSortValue = (item) => SORT_VALUES.includes(item)

const codeList = Joi.string()
  .max(MAX_CODE_LIST_LENGTH)
  .custom(listOf(isCode, { maxItems: MAX_FILTER_VALUES }))
const idList = Joi.string()
  .max(MAX_ID_LIST_LENGTH)
  .custom(listOf(isId, { maxItems: MAX_FILTER_VALUES }))

// Each filter, and which of its values are known: codes in its reference
// list, or IDs of records that exist
const knownCodesIn = (collectionName) => (db, codes) =>
  findKnownCodes(db, collectionName, codes)
const idsOf = (records) => records.map(({ id }) => id)

const FILTERS = Object.freeze({
  dataAssetType: {
    values: codeList,
    known: knownCodesIn(collectionNames.dataAssetTypes)
  },
  domain: { values: codeList, known: knownCodesIn(collectionNames.domains) },
  category: {
    values: codeList,
    known: knownCodesIn(collectionNames.categories)
  },
  organisation: {
    values: idList,
    known: async (db, ids) => idsOf(await findOrganisations(db, ids))
  },
  deliveryGroup: {
    values: idList,
    known: async (db, ids) => idsOf(await findDeliveryGroups(db, ids))
  },
  publicationState: {
    values: codeList,
    known: knownCodesIn(collectionNames.publicationStates)
  }
})

/**
 * The Joi rules for a search's query parameters, as the OpenAPI document
 * gives them. Lists of codes and IDs, and `sort`, become lists of their
 * values, each once. `filter[search]` becomes the tidied search terms.
 */
export const SEARCH_QUERY = Joi.object({
  [parameters.search]: requestFields.searchTerms,
  ...Object.fromEntries(
    Object.entries(FILTERS).map(([name, { values }]) => [
      filterParameter(name),
      values
    ])
  ),
  [parameters.managed]: Joi.string().valid(MANAGED_VALUE),
  [parameters.sort]: Joi.string()
    .max(MAX_SORT_LENGTH)
    .custom(listOf(isSortValue)),
  ...pageQueryParameters,
  [parameters.include]: Joi.string().valid(...INCLUDE_VALUES)
})

/**
 * Whether a validated query asks for the data assets the user manages.
 * @param {Record<string, unknown>} query
 * @returns {boolean}
 */
export function asksForManaged(query) {
  return query[parameters.managed] === MANAGED_VALUE
}

/**
 * The filters a validated query asks for, with only their known values, in
 * the order asked. A filter with none isn't in the result, so it isn't
 * applied, as the search page does with a value it doesn't know.
 * @param {import('mongodb').Db} db
 * @param {Record<string, unknown>} query
 * @returns {Promise<Record<string, string[]>>}
 */
export async function knownFilters(db, query) {
  const asked = Object.entries(FILTERS).filter(
    ([name]) => query[filterParameter(name)] !== undefined
  )
  const found = await Promise.all(
    asked.map(async ([name, { known }]) => {
      const values = query[filterParameter(name)]
      const knownValues = new Set(await known(db, values))
      return [name, values.filter((value) => knownValues.has(value))]
    })
  )

  return Object.fromEntries(found.filter(([, values]) => values.length > 0))
}

/**
 * The query parameters each page link keeps, as they were sent: every one
 * but the page's own.
 * @param {Record<string, string>} sent the query as sent, once validated
 * @returns {Record<string, string>}
 */
export function linkParameters(sent) {
  return Object.fromEntries(
    Object.entries(sent).filter(
      ([name]) => name !== parameters.pageNumber && name !== parameters.pageSize
    )
  )
}
