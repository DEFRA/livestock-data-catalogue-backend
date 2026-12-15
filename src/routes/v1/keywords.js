import Joi from 'joi'

import { httpStatus } from '#/common/constants/http-status.js'
import { catalogueRolesOf, roles } from '#/common/constants/roles.js'
import { logRecordSaved } from '#/common/helpers/logging/record-saved.js'
import { collectionNames } from '#/database/collection-names.js'
import { roleActedIn } from '#/domain/permissions.js'
import {
  newResourceContent,
  newResourceDocument
} from '#/json-api/new-resource.js'
import {
  pageLinksAndMeta,
  pageQueryParameters,
  requestedPage
} from '#/json-api/pages.js'
import { requestFields } from '#/json-api/request-fields.js'
import { keywordResource } from '#/json-api/supporting-resources.js'
import { rateLimitKinds, rateLimitedAs } from '#/plugins/rate-limit.js'
import { findOrAddKeyword, listKeywords } from '#/repositories/keywords.js'

const KEYWORDS = collectionNames.keywords
const ADDRESS = '/v1/keywords'
const SEARCH = 'filter[search]'
const DEFAULT_LANGUAGE = 'en'

const KEYWORD_ROLES = Object.freeze([roles.dataSteward, roles.administrator])

const LIST_QUERY = Joi.object({
  [SEARCH]: requestFields.name.default(''),
  ...pageQueryParameters
})

const NEW_KEYWORD = newResourceDocument({
  name: requestFields.name.required(),
  languageCode: requestFields.languageCode
})

const ADDED = Object.freeze({
  record: 'keyword',
  action: 'keyword-added',
  message: 'Keyword added'
})

const listRoute = {
  method: 'GET',
  path: ADDRESS,
  options: {
    auth: { access: { scope: KEYWORD_ROLES } },
    plugins: rateLimitedAs(rateLimitKinds.searches),
    validate: { query: LIST_QUERY }
  },
  handler: async (request) => {
    const page = requestedPage(request.query)
    const nameStart = request.query[SEARCH]
    const { total, keywords } = await listKeywords(request.db, {
      nameStart,
      skip: page.skip,
      limit: page.size
    })

    return {
      data: keywords.map(keywordResource),
      ...pageLinksAndMeta(
        ADDRESS,
        page,
        total,
        nameStart === '' ? {} : { [SEARCH]: nameStart }
      )
    }
  }
}

const findOrAddRoute = {
  method: 'POST',
  path: ADDRESS,
  options: {
    auth: { access: { scope: KEYWORD_ROLES } },
    plugins: rateLimitedAs(rateLimitKinds.keywords),
    validate: { payload: NEW_KEYWORD }
  },
  handler: async (request, h) => {
    const { attributes } = newResourceContent(request.payload, KEYWORDS)
    const user = { roles: catalogueRolesOf(request.auth.credentials.scope) }
    const { added, keyword } = await findOrAddKeyword(
      request.db,
      {
        name: attributes.name,
        languageCode: attributes.languageCode ?? DEFAULT_LANGUAGE
      },
      { userId: request.auth.credentials.user.id, now: new Date() }
    )

    if (!added) {
      return h.response({ data: keywordResource(keyword) })
    }

    logRecordSaved(
      request,
      { ...ADDED, roleCode: roleActedIn(user) },
      keyword.id
    )

    return h
      .response({ data: keywordResource(keyword) })
      .code(httpStatus.created)
  }
}

export const keywordRoutes = [listRoute, findOrAddRoute]
