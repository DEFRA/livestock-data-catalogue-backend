import { httpStatus } from '#/common/constants/http-status.js'
import { MAX_REFERENCE_LIST_VALUES } from '#/common/constants/limits.js'
import { everyone, roles } from '#/common/constants/roles.js'
import { auditChangeSaved } from '#/common/helpers/logging/audit-events.js'
import {
  collectionNames,
  referenceCollectionNames
} from '#/database/collection-names.js'
import { referenceValueFieldNames } from '#/database/validators/reference-values.js'
import { isDeliveryMechanism } from '#/domain/reference-values.js'
import { errorObject, jsonApiError } from '#/json-api/errors.js'
import {
  attributesOfNewResource,
  newResourceDocument
} from '#/json-api/new-resource.js'
import { requestFields } from '#/json-api/request-fields.js'
import { rateLimitKinds, rateLimitedAs } from '#/plugins/rate-limit.js'
import {
  relationshipTypes,
  securityClassifications,
  updateFrequencies
} from '#/reference-data/code-lists.js'
import { madeByRoles } from '#/reference-data/internal-codes.js'
import {
  addReferenceValue,
  listReferenceValues
} from '#/repositories/reference-values.js'

const REFERENCE_LIST_CACHE_CONTROL = 'public, max-age=300'

const VALUE_ADDED = Object.freeze({
  action: 'reference-value-added',
  message: 'Reference value added',
  roleCode: madeByRoles.catalogueAdministrator
})

const CODE_POINTER = '/data/attributes/code'
const NAME_POINTER = '/data/attributes/name'

const ATTRIBUTE_RULES = Object.freeze({
  code: requestFields.code.required(),
  name: requestFields.name.required(),
  description: requestFields.text,
  vocabularyReference: requestFields.webAddress,
  reference: requestFields.webAddress,
  mediaType: requestFields.name,
  versionNumber: requestFields.name
})

const CODE_LISTS = Object.freeze({
  updateFrequencies,
  relationshipTypes,
  securityClassifications
})

const IN_USE_ERRORS = Object.freeze([
  {
    isInUse: ({ codeInUse }) => codeInUse,
    code: 'CODE_IN_USE',
    pointer: CODE_POINTER
  },
  {
    isInUse: ({ nameInUse }) => nameInUse,
    code: 'NAME_IN_USE',
    pointer: NAME_POINTER
  }
])

function addressOf(type) {
  const hyphenated = type.replaceAll(
    /[A-Z]/g,
    (letter) => `-${letter.toLowerCase()}`
  )
  return `/v1/${hyphenated}`
}

function toResource(type, { systemCreatedDateTime, ...attributes }) {
  return {
    type,
    id: attributes.code,
    attributes,
    ...(systemCreatedDateTime && {
      meta: { systemCreatedDateTime: systemCreatedDateTime.toISOString() }
    })
  }
}

function listRoute(type, readValues) {
  return {
    method: 'GET',
    path: addressOf(type),
    options: {
      auth: { access: { scope: everyone } }
    },
    handler: async (request, h) => {
      const values = await readValues(request)
      warnIfListIsCut(request, type, values)

      return h
        .response({
          data: values.map((value) => toResource(type, value)),
          meta: { total: values.length }
        })
        .header('cache-control', REFERENCE_LIST_CACHE_CONTROL)
        .vary('authorization')
    }
  }
}

function warnIfListIsCut(request, type, values) {
  if (values.length >= MAX_REFERENCE_LIST_VALUES) {
    request.logger.warn(
      { referenceValue: { list: type } },
      `The ${type} list has reached the ${MAX_REFERENCE_LIST_VALUES} values a list sends, so any more are left out`
    )
  }
}

function logValueAdded(request, type, { code }) {
  const subject = { referenceValue: { list: type, code } }

  request.logger.info(
    {
      event: {
        category: ['database'],
        type: ['change'],
        action: VALUE_ADDED.action,
        outcome: 'success'
      },
      ...subject
    },
    VALUE_ADDED.message
  )
  auditChangeSaved(request, { ...VALUE_ADDED, subject })
}

function attributeRulesFor(type) {
  return Object.fromEntries(
    referenceValueFieldNames[type].map((name) => [name, ATTRIBUTE_RULES[name]])
  )
}

function assertMayBeAdded(type, { code }) {
  if (type === collectionNames.dataAssetTypes && isDeliveryMechanism(code)) {
    throw jsonApiError([
      errorObject('DELIVERY_MECHANISM_NOT_A_TYPE', {
        source: { pointer: CODE_POINTER }
      })
    ])
  }
}

function inUseError(inUse) {
  return jsonApiError(
    IN_USE_ERRORS.filter(({ isInUse }) => isInUse(inUse)).map(
      ({ code, pointer }) => errorObject(code, { source: { pointer } })
    )
  )
}

function addRoute(type) {
  return {
    method: 'POST',
    path: addressOf(type),
    options: {
      auth: { access: { scope: [roles.administrator] } },
      plugins: rateLimitedAs(rateLimitKinds.changes),
      validate: {
        payload: newResourceDocument(attributeRulesFor(type))
      }
    },
    handler: async (request, h) => {
      const attributes = attributesOfNewResource(request.payload, type)
      assertMayBeAdded(type, attributes)

      const result = await addReferenceValue(request.db, type, attributes, {
        userId: request.auth.credentials.user.id,
        now: new Date()
      })

      if (!result.added) {
        throw inUseError(result)
      }

      logValueAdded(request, type, result.value)

      return h
        .response({ data: toResource(type, result.value) })
        .code(httpStatus.created)
    }
  }
}

export const referenceDataRoutes = [
  ...referenceCollectionNames.flatMap((type) => [
    listRoute(type, (request) => listReferenceValues(request.db, type)),
    addRoute(type)
  ]),
  ...Object.entries(CODE_LISTS).map(([type, values]) =>
    listRoute(type, () => values)
  )
]
