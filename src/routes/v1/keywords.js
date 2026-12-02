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
// A keyword with no language given is in English (S14, Q18)
const DEFAULT_LANGUAGE = 'en'

// Data stewards describe data assets with keywords; catalogue
// administrators can too (rules, section 2)
const KEYWORD_ROLES = Object.freeze([roles.dataSteward, roles.administrator])

// The start of a keyword's name: at most 200 characters, the longest a
// name can be, tidied as a name is. Empty or blank text lists every keyword
const LIST_QUERY = Joi.object({
  [SEARCH]: requestFields.name.default(''),
  ...pageQueryParameters
})

const NEW_KEYWORD = newResourceDocument({
  name: requestFields.name.required(),
  languageCode: requestFields.languageCode
})

// One line, and one audit event, for each keyword added, with only its ID
// (`logRecordSaved`). Finding one that exists saves nothing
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
    // Search words reach CDP's platform logs in the address, as for data
    // asset searches, so this is limited as a search (API, section 10)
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
    // Its own limit, because one keywords save can add up to 30 (A8)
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

    // A keyword has no address of its own, so no Location header (A7)
    return h
      .response({ data: keywordResource(keyword) })
      .code(httpStatus.created)
  }
}

/**
 * The keywords API (API, sections 6.3 and 6.5; S14). Data stewards and
 * catalogue administrators list keywords, optionally those whose name
 * starts with some text, for suggestions, and find or add one by name,
 * ignoring case, so "cattle" reuses "Cattle". A keyword is in English
 * unless another language is given. Keywords are never changed or
 * removed (BQ5).
 */
export const keywordRoutes = [listRoute, findOrAddRoute]
