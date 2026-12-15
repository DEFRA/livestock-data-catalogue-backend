import Joi from 'joi'

import { httpStatus } from '#/common/constants/http-status.js'
import { dataAssetChangeResource } from '#/json-api/data-asset-change-resource.js'
import { isNotModified } from '#/json-api/entity-tags.js'
import { JSON_API_MEDIA_TYPE } from '#/json-api/media-type.js'
import {
  pageLinksAndMeta,
  pageQueryParameters,
  requestedPage
} from '#/json-api/pages.js'
import { rateLimitKinds, rateLimitedAs } from '#/plugins/rate-limit.js'
import { listDataAssetChanges } from '#/repositories/data-asset-changes.js'
import {
  dataAssetResponse,
  managedDataAsset
} from '#/routes/v1/data-asset-access.js'
import { changeNamesFor } from '#/routes/v1/data-asset-change-names.js'
import { MANAGER_ROLES } from '#/routes/v1/data-asset-item-changes.js'
import { ADDRESS_PARAMETERS } from '#/routes/v1/data-asset-requests.js'

const CHANGES_READ = 'data-asset-changes-read'

async function readChangeHistory(request, h) {
  const { dataAsset } = await managedDataAsset(request)

  if (isNotModified(request, dataAsset.systemRevisionNumber)) {
    return dataAssetResponse(h, dataAsset, null).code(httpStatus.notModified)
  }
  if (request.method === 'head') {
    return dataAssetResponse(h, dataAsset, null)
      .code(httpStatus.ok)
      .type(JSON_API_MEDIA_TYPE)
  }

  const page = requestedPage(request.query)
  const { total, entries } = await listDataAssetChanges(
    request.db,
    dataAsset.id,
    { skip: page.skip, limit: page.size }
  )
  const names = await changeNamesFor(request, entries, CHANGES_READ)
  const { links, meta } = pageLinksAndMeta(request.path, page, total)

  return dataAssetResponse(h, dataAsset, {
    data: entries.map((entry) =>
      dataAssetChangeResource(entry, {
        identifier: dataAsset.identifier,
        names
      })
    ),
    links,
    meta
  })
}

const readRoute = {
  method: 'GET',
  path: '/v1/data-assets/{dataAssetIdentifier}/changes',
  options: {
    auth: { access: { scope: MANAGER_ROLES } },
    plugins: rateLimitedAs(rateLimitKinds.peopleSearches),
    validate: {
      params: ADDRESS_PARAMETERS,
      query: Joi.object(pageQueryParameters)
    }
  },
  handler: readChangeHistory
}

export const dataAssetChangeRoutes = [readRoute]
