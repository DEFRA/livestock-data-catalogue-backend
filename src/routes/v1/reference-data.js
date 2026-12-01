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

// Reference lists change rarely, are the same for everyone and hold nothing
// personal, so the UI may keep them for 5 minutes (API, section 6.4; A7).
// Every other response, including a list's errors, stays `no-store`.
const REFERENCE_LIST_CACHE_CONTROL = 'public, max-age=300'

// What adding a value is called in its log line and audit event. Only a
// catalogue administrator adds one
const VALUE_ADDED = Object.freeze({
  action: 'reference-value-added',
  message: 'Reference value added',
  roleCode: madeByRoles.catalogueAdministrator
})

const CODE_POINTER = '/data/attributes/code'
const NAME_POINTER = '/data/attributes/name'

// Every attribute a new reference value can have. Each list takes the ones
// its collection holds, so a licence refuses a description, for example
const ATTRIBUTE_RULES = Object.freeze({
  code: requestFields.code.required(),
  name: requestFields.name.required(),
  description: requestFields.text,
  vocabularyReference: requestFields.webAddress,
  reference: requestFields.webAddress,
  mediaType: requestFields.name,
  versionNumber: requestFields.name
})

// The 3 code lists held in code, by resource type. None of their stories
// lets anyone add a value, so they have no POST (data model, section 3.9)
const CODE_LISTS = Object.freeze({
  updateFrequencies,
  relationshipTypes,
  securityClassifications
})

// What a value in use gets: both errors when its code and name are in use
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

/**
 * A list's address: `/v1/` and its resource type in lower case with
 * hyphens, such as `/v1/organisation-types`.
 * @param {string} type
 */
function addressOf(type) {
  const hyphenated = type.replaceAll(
    /[A-Z]/g,
    (letter) => `-${letter.toLowerCase()}`
  )
  return `/v1/${hyphenated}`
}

// A reference value as a JSON:API resource. Its code is its ID, and it has
// no address of its own, so no `links.self` (A7). Values held in code have
// no creation time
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

      // `public` lets a shared cache keep a response to a request with a
      // token, so it must only give it to a request with one too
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

// A list holds tens of values, so one that reaches the most a list sends
// has values left out, which someone needs to know about
function warnIfListIsCut(request, type, values) {
  if (values.length >= MAX_REFERENCE_LIST_VALUES) {
    request.logger.warn(
      { referenceValue: { list: type } },
      `The ${type} list has reached the ${MAX_REFERENCE_LIST_VALUES} values a list sends, so any more are left out`
    )
  }
}

// One line for each value added, with only the list and the code, never the
// typed name or description. Who added it is in the record: BQ25 allows a
// user's Entra Object ID in security events only. The audit event for the
// Security Operations Centre also holds who added it and the role they
// acted in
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

// S08: "delivery mechanisms belong to Distribution Type", so they can't be
// added as data asset types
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

      // No Location header: a reference value has no address of its own
      return h
        .response({ data: toResource(type, result.value) })
        .code(httpStatus.created)
    }
  }
}

/**
 * The 16 reference lists (API, section 6.4). Everyone with a catalogue role
 * can read them. Catalogue administrators can add a value to the 13 held
 * in the database, with a unique code and a name unique ignoring case
 * (S02, S08 to S11, S13, S15, S17, S19 to S23). New publication states and
 * governance roles have no behaviour until a story gives them some (BQ12).
 */
export const referenceDataRoutes = [
  ...referenceCollectionNames.flatMap((type) => [
    listRoute(type, (request) => listReferenceValues(request.db, type)),
    addRoute(type)
  ]),
  ...Object.entries(CODE_LISTS).map(([type, values]) =>
    listRoute(type, () => values)
  )
]
