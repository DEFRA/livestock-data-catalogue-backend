import Joi from 'joi'

import { httpStatus } from '#/common/constants/http-status.js'
import { catalogueRolesOf } from '#/common/constants/roles.js'
import { logRecordSaved } from '#/common/helpers/logging/record-saved.js'
import { collectionNames } from '#/database/collection-names.js'
import { roleActedIn } from '#/domain/permissions.js'
import { errorObject, jsonApiError } from '#/json-api/errors.js'
import {
  attributesOfNewResource,
  newResourceDocument
} from '#/json-api/new-resource.js'
import {
  pageLinksAndMeta,
  pageQueryParameters,
  requestedPage
} from '#/json-api/pages.js'
import { requestFields } from '#/json-api/request-fields.js'
import { dataServiceResource } from '#/json-api/supporting-resources.js'
import { rateLimitKinds, rateLimitedAs } from '#/plugins/rate-limit.js'
import {
  addDataService,
  listDataServices
} from '#/repositories/data-services.js'
import { MANAGER_ROLES } from '#/routes/v1/data-asset-item-changes.js'

const DATA_SERVICES = collectionNames.dataServices
const ADDRESS = '/v1/data-services'
const TITLE_NAME_POINTER = '/data/attributes/titleName'

const DATA_SERVICE_ROLES = MANAGER_ROLES

const NEW_DATA_SERVICE = newResourceDocument({
  titleName: requestFields.name.required(),
  description: requestFields.text,
  endpointReference: requestFields.webAddress
})

const ADDED = Object.freeze({
  record: 'dataService',
  action: 'data-service-added',
  message: 'Data service added'
})

const listRoute = {
  method: 'GET',
  path: ADDRESS,
  options: {
    auth: { access: { scope: DATA_SERVICE_ROLES } },
    validate: { query: Joi.object(pageQueryParameters) }
  },
  handler: async (request) => {
    const page = requestedPage(request.query)
    const { total, dataServices } = await listDataServices(request.db, {
      skip: page.skip,
      limit: page.size
    })

    return {
      data: dataServices.map(dataServiceResource),
      ...pageLinksAndMeta(ADDRESS, page, total)
    }
  }
}

const createRoute = {
  method: 'POST',
  path: ADDRESS,
  options: {
    auth: { access: { scope: DATA_SERVICE_ROLES } },
    plugins: rateLimitedAs(rateLimitKinds.changes),
    validate: { payload: NEW_DATA_SERVICE }
  },
  handler: async (request, h) => {
    const { titleName, description, endpointReference } =
      attributesOfNewResource(request.payload, DATA_SERVICES)

    const result = await addDataService(
      request.db,
      {
        titleName,
        ...(endpointReference && { endpointReference }),
        ...(description && { description })
      },
      { userId: request.auth.credentials.user.id, now: new Date() }
    )

    if (!result.added) {
      throw jsonApiError([
        errorObject('TITLE_NAME_IN_USE', {
          source: { pointer: TITLE_NAME_POINTER }
        })
      ])
    }

    const { dataService } = result
    const user = { roles: catalogueRolesOf(request.auth.credentials.scope) }
    logRecordSaved(
      request,
      { ...ADDED, roleCode: roleActedIn(user) },
      dataService.id
    )

    return h
      .response({ data: dataServiceResource(dataService) })
      .code(httpStatus.created)
  }
}

export const dataServiceRoutes = [listRoute, createRoute]
