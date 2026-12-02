import Joi from 'joi'

import { httpStatus } from '#/common/constants/http-status.js'
import { catalogueRolesOf, roles } from '#/common/constants/roles.js'
import { logRecordSaved } from '#/common/helpers/logging/record-saved.js'
import { collectionNames } from '#/database/collection-names.js'
import { roleActedIn } from '#/domain/permissions.js'
import { unknownCodeDetail } from '#/domain/reference-values.js'
import { errorObject, jsonApiError } from '#/json-api/errors.js'
import {
  newResourceContent,
  newResourceDocument
} from '#/json-api/new-resource.js'
import {
  pageLinksAndMeta,
  pageQueryParameters,
  requestedPage
} from '#/json-api/pages.js'
import { linkedId, toOneRelationship } from '#/json-api/relationships.js'
import { requestFields } from '#/json-api/request-fields.js'
import { informationAssetResource } from '#/json-api/supporting-resources.js'
import { rateLimitKinds, rateLimitedAs } from '#/plugins/rate-limit.js'
import { securityClassifications } from '#/reference-data/code-lists.js'
import { codesOf } from '#/reference-data/frozen-list.js'
import {
  addInformationAsset,
  listInformationAssets
} from '#/repositories/information-assets.js'

const INFORMATION_ASSETS = collectionNames.informationAssets
const ADDRESS = '/v1/information-assets'
const CLASSIFICATION = 'securityClassification'
const CLASSIFICATION_POINTER = `/data/relationships/${CLASSIFICATION}`
const NAME_POINTER = '/data/attributes/name'
const CLASSIFICATION_CODES = Object.freeze(codesOf(securityClassifications))

// Data stewards link data assets to information assets, and can add a
// basic one; catalogue administrators can too (rules, section 2)
const INFORMATION_ASSET_ROLES = Object.freeze([
  roles.dataSteward,
  roles.administrator
])

// Every member is needed to save (S25)
const NEW_INFORMATION_ASSET = newResourceDocument(
  {
    name: requestFields.name.required(),
    retentionPeriodDescription: requestFields.text.required()
  },
  {
    [CLASSIFICATION]: toOneRelationship(
      'securityClassifications',
      requestFields.code
    ).required()
  }
)

// One line, and one audit event, for each information asset added, with
// only its ID (`logRecordSaved`)
const ADDED = Object.freeze({
  record: 'informationAsset',
  action: 'information-asset-added',
  message: 'Information asset added'
})

// The rules, section 5, step 7: the classification is in its code list
// (S25: Reject an unknown Security Classification)
function assertKnownClassification(code) {
  if (!CLASSIFICATION_CODES.includes(code)) {
    throw jsonApiError([
      errorObject('UNKNOWN_CODE', {
        detail: unknownCodeDetail(code, 'Security Classification'),
        source: { pointer: CLASSIFICATION_POINTER }
      })
    ])
  }
}

const listRoute = {
  method: 'GET',
  path: ADDRESS,
  options: {
    auth: { access: { scope: INFORMATION_ASSET_ROLES } },
    validate: { query: Joi.object(pageQueryParameters) }
  },
  handler: async (request) => {
    const page = requestedPage(request.query)
    const { total, informationAssets } = await listInformationAssets(
      request.db,
      { skip: page.skip, limit: page.size }
    )

    return {
      data: informationAssets.map(informationAssetResource),
      ...pageLinksAndMeta(ADDRESS, page, total)
    }
  }
}

const createRoute = {
  method: 'POST',
  path: ADDRESS,
  options: {
    auth: { access: { scope: INFORMATION_ASSET_ROLES } },
    plugins: rateLimitedAs(rateLimitKinds.changes),
    validate: { payload: NEW_INFORMATION_ASSET }
  },
  handler: async (request, h) => {
    const { attributes, relationships } = newResourceContent(
      request.payload,
      INFORMATION_ASSETS
    )
    const securityClassificationCode = linkedId(relationships, CLASSIFICATION)
    assertKnownClassification(securityClassificationCode)

    const result = await addInformationAsset(
      request.db,
      {
        name: attributes.name,
        retentionPeriodDescription: attributes.retentionPeriodDescription,
        securityClassificationCode
      },
      { userId: request.auth.credentials.user.id, now: new Date() }
    )

    if (!result.added) {
      throw jsonApiError([
        errorObject('NAME_IN_USE', { source: { pointer: NAME_POINTER } })
      ])
    }

    const { informationAsset } = result
    const user = { roles: catalogueRolesOf(request.auth.credentials.scope) }
    logRecordSaved(
      request,
      { ...ADDED, roleCode: roleActedIn(user) },
      informationAsset.id
    )

    // An information asset has no address of its own, so no Location
    // header (A7)
    return h
      .response({ data: informationAssetResource(informationAsset) })
      .code(httpStatus.created)
  }
}

/**
 * The information assets API (API, sections 6.3 and 6.5; S25). Data
 * stewards and catalogue administrators list information assets, to link
 * a data asset to one, and add a basic one: its name, unique ignoring
 * case, its security classification and its retention period. Information
 * assets are never changed or removed in Phase 1 (BQ5).
 */
export const informationAssetRoutes = [listRoute, createRoute]
