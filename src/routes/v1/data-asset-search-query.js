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

const SEPARATOR = ','
const MANAGED_VALUE = 'true'
const MAX_CODE_LIST_LENGTH = 2550
const MAX_ID_LIST_LENGTH = 1850
const MAX_SORT_LENGTH = 100
const NOT_A_LIST = 'any.invalid'

export const parameters = Object.freeze({
  search: 'filter[search]',
  managed: 'filter[managed]',
  publicationState: 'filter[publicationState]',
  sort: 'sort',
  include: 'include',
  pageNumber: 'page[number]',
  pageSize: 'page[size]'
})

export const INCLUDE_VALUES = Object.freeze([
  'organisation',
  'deliveryGroup',
  'organisation,deliveryGroup',
  'deliveryGroup,organisation'
])

function filterParameter(name) {
  return `filter[${name}]`
}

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

export function asksForManaged(query) {
  return query[parameters.managed] === MANAGED_VALUE
}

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

export function linkParameters(sent) {
  return Object.fromEntries(
    Object.entries(sent).filter(
      ([name]) => name !== parameters.pageNumber && name !== parameters.pageSize
    )
  )
}
