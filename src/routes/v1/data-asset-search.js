import { everyone } from '#/common/constants/roles.js'
import {
  managedDataAssetsOf,
  mayListManagedDataAssets
} from '#/domain/permissions.js'
import { wordsOf } from '#/domain/search-words.js'
import { dataAssetSummaryResource } from '#/json-api/data-asset-resource.js'
import { errorObject, jsonApiError } from '#/json-api/errors.js'
import { pageLinksAndMeta, requestedPage } from '#/json-api/pages.js'
import { rateLimitKinds, rateLimitedAs } from '#/plugins/rate-limit.js'
import { todayInLondon } from '#/repositories/business-dates.js'
import {
  countFacets,
  searchDataAssets
} from '#/repositories/data-asset-searches.js'
import { findDeliveryGroups } from '#/repositories/delivery-groups.js'
import { findOrganisations } from '#/repositories/organisations.js'
import { catalogueUserOf } from '#/routes/v1/data-asset-requests.js'
import {
  SEARCH_QUERY,
  asksForManaged,
  knownFilters,
  linkParameters,
  parameters
} from '#/routes/v1/data-asset-search-query.js'
import { deliveryGroupResource } from '#/routes/v1/delivery-groups.js'
import { organisationResource } from '#/routes/v1/organisations.js'

const LIST_ADDRESS = '/v1/data-assets'
const INCLUDE_SEPARATOR = ','

async function listAmong(request) {
  const { query } = request

  if (!asksForManaged(query)) {
    if (query[parameters.publicationState] !== undefined) {
      throw jsonApiError([
        errorObject('INVALID_QUERY_PARAMETER', {
          detail: `${parameters.publicationState} can only be used with ${parameters.managed}=true`,
          source: { parameter: parameters.publicationState }
        })
      ])
    }
    return { visible: true }
  }

  const user = await catalogueUserOf(request)

  if (!mayListManagedDataAssets(user)) {
    throw jsonApiError([errorObject('FORBIDDEN')])
  }

  return { ...managedDataAssetsOf(user), today: todayInLondon(new Date()) }
}

function appliedFiltersOf({ searchTerms, filters, among }) {
  return {
    ...(searchTerms !== '' && { search: searchTerms }),
    ...filters,
    ...(among.visible !== true && { managed: true })
  }
}

function linkedIds(dataAssets, field) {
  return [
    ...new Set(
      dataAssets
        .map((dataAsset) => dataAsset[field])
        .filter((id) => id !== undefined)
    )
  ]
}

async function includedRecords(db, include, dataAssets) {
  const asked = new Set(include.split(INCLUDE_SEPARATOR))
  const [organisations, deliveryGroups] = await Promise.all([
    asked.has('organisation')
      ? findOrganisations(db, linkedIds(dataAssets, 'organisationId'))
      : [],
    asked.has('deliveryGroup')
      ? findDeliveryGroups(db, linkedIds(dataAssets, 'deliveryGroupId'))
      : []
  ])

  return [
    ...organisations.map(organisationResource),
    ...deliveryGroups.map(deliveryGroupResource)
  ]
}

async function listDataAssets(request) {
  const { db, query } = request
  const among = await listAmong(request)
  const searchTerms = query[parameters.search] ?? ''
  const words = wordsOf(searchTerms)
  const filters = await knownFilters(db, query)
  const page = requestedPage(query)
  const search = { words, filters, among, sort: query[parameters.sort] ?? [] }

  const [found, facets] = await Promise.all([
    searchDataAssets(db, search, { skip: page.skip, limit: page.size }),
    among.visible === true ? countFacets(db, { words, filters }) : null
  ])
  const include = query[parameters.include]
  const { links, meta } = pageLinksAndMeta(
    LIST_ADDRESS,
    page,
    found.total,
    linkParameters(request.orig.query)
  )

  return {
    data: found.dataAssets.map(dataAssetSummaryResource),
    ...(include && {
      included: await includedRecords(db, include, found.dataAssets)
    }),
    links,
    meta: {
      ...meta,
      appliedFilters: appliedFiltersOf({ searchTerms, filters, among }),
      ...(facets && { facets })
    }
  }
}

const listRoute = {
  method: 'GET',
  path: LIST_ADDRESS,
  options: {
    auth: { access: { scope: everyone } },
    plugins: rateLimitedAs(rateLimitKinds.searches),
    validate: { query: SEARCH_QUERY }
  },
  handler: listDataAssets
}

export const dataAssetSearchRoutes = [listRoute]
