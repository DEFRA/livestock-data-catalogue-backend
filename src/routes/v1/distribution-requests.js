import Joi from 'joi'

import { LOWER_CASE_UUID_PATTERN } from '#/common/constants/patterns.js'
import { collectionNames } from '#/database/collection-names.js'
import { DISTRIBUTION_MEMBERS } from '#/domain/distributions.js'
import { changedResourceDocument } from '#/json-api/changed-resource.js'
import { DISTRIBUTION_LINK_TYPES } from '#/json-api/data-asset-items.js'
import { jsonApiError } from '#/json-api/errors.js'
import { newResourceDocument } from '#/json-api/new-resource.js'
import { linkedId, toOneRelationship } from '#/json-api/relationships.js'
import {
  notRemovable,
  removableText,
  requestFields
} from '#/json-api/request-fields.js'
import { findSupportingRecords } from '#/repositories/supporting-records.js'
import {
  databaseCodeErrors,
  linkErrors
} from '#/routes/v1/data-asset-references.js'
import { ADDRESS_PARAMETERS } from '#/routes/v1/data-asset-requests.js'

// What a request to add or change a distribution may send (API, sections
// 4.1 and 6.2; rules, sections 5 and 5.1), the values it asks for, and
// the rules, section 5, step 7: every code is in its list, and its data
// service exists.

const NAME = 'name'

// Any text is let through as a data service's ID, so one that isn't a
// UUID gets the same 404 as one that names no data service (rules,
// section 5.1)
const ANY_ID = Joi.string().allow('')

// Each attribute's rules. Addresses are `https` or `http`, and a broker
// reference may also use a message broker's scheme (BQ24, A2)
const ATTRIBUTES = Object.freeze({
  [NAME]: requestFields.name,
  description: requestFields.text,
  accessReference: requestFields.webAddress,
  downloadReference: requestFields.webAddress,
  brokerReference: requestFields.brokerAddress,
  topicName: requestFields.name,
  byteSizeQuantity: requestFields.byteSize,
  versionNumber: requestFields.name
})

const DATA_SERVICE = 'dataService'

// Each relationship links to a reference value by its code, or to a data
// service by its ID. Each can be sent as `null`: on a change it removes
// the link, and on a new distribution it's the same as not sending it
const RELATIONSHIPS = Object.fromEntries(
  Object.entries(DISTRIBUTION_LINK_TYPES).map(([name, type]) => [
    name,
    toOneRelationship(
      type,
      name === DATA_SERVICE ? ANY_ID : requestFields.code,
      {
        removable: true
      }
    )
  ])
)

/**
 * The Joi schema for a new distribution: only its name is needed to save
 * (S18), every problem is reported at once, and unknown members are
 * refused with 400 UNKNOWN_MEMBER.
 */
export const NEW_DISTRIBUTION = newResourceDocument(
  { ...ATTRIBUTES, [NAME]: ATTRIBUTES[NAME].required() },
  RELATIONSHIPS,
  { relationshipsRequired: false }
)

// A change sends only the members to change. `null`, or optional text
// that's blank once trimmed, removes a value; the name can't be removed
// (400 REQUIRED)
function removable(name, schema) {
  if (name === NAME) {
    return notRemovable(schema)
  }
  return schema.type === 'string' ? removableText(schema) : schema.allow(null)
}

/** The Joi schema for a change to a distribution. */
export const DISTRIBUTION_CHANGE = changedResourceDocument({
  attributes: Object.fromEntries(
    Object.entries(ATTRIBUTES).map(([name, schema]) => [
      name,
      removable(name, schema)
    ])
  ),
  relationships: RELATIONSHIPS
})

/**
 * A distribution is looked up only inside the data asset in the address:
 * anything that isn't a lower-case UUID gets 404.
 */
export const DISTRIBUTION_ADDRESS_PARAMETERS = ADDRESS_PARAMETERS.keys({
  distributionId: Joi.string().pattern(LOWER_CASE_UUID_PATTERN).required()
})

/**
 * The values a request asks for, by the fields they're saved in, from its
 * attributes and relationships: `null` for a removal, including blank
 * text, and a code or a data service's ID as text. Only the members the
 * request sends are given.
 * @param {{ attributes: object, relationships: object }} content
 * @returns {Record<string, unknown>}
 */
export function requestedDistributionFields({ attributes, relationships }) {
  const requested = {}

  for (const { name, field } of DISTRIBUTION_MEMBERS) {
    if (Object.hasOwn(attributes, name)) {
      requested[field] = attributes[name] === '' ? null : attributes[name]
      continue
    }
    if (Object.hasOwn(relationships, name)) {
      requested[field] = linkedId(relationships, name)
    }
  }

  return requested
}

/**
 * A new distribution's values, from what the request asks for: those it
 * sends as `null` are left out.
 * @param {Record<string, unknown>} requested from
 *   `requestedDistributionFields`
 * @returns {Record<string, unknown>}
 */
export function newDistributionFields(requested) {
  return Object.fromEntries(
    Object.entries(requested).filter(([, value]) => value !== null)
  )
}

// Codes from the reference lists in the database: the field each is saved
// in, its relationship, its list and the list's name in the stories'
// words (S19 to S23)
const DISTRIBUTION_CODES = Object.freeze([
  [
    'distributionTypeCode',
    'distributionType',
    collectionNames.distributionTypes,
    'Distribution Type'
  ],
  [
    'accessMethodCode',
    'accessMethod',
    collectionNames.accessMethods,
    'Access Method'
  ],
  [
    'distributionFormatCode',
    'distributionFormat',
    collectionNames.distributionFormats,
    'Distribution Format'
  ],
  [
    'authenticationMethodCode',
    'authenticationMethod',
    collectionNames.authenticationMethods,
    'Authentication Method'
  ],
  ['licenceCode', 'licence', collectionNames.licences, 'Licence']
])

function findDataServices(db, ids) {
  return findSupportingRecords(db, collectionNames.dataServices, ids)
}

/**
 * Checks every code and the data service a distribution's change sets
 * exist (rules, section 5, step 7): 404 UNKNOWN_CODE in the stories'
 * words, such as `"PDF" is not a recognised Distribution Format`, and
 * UNKNOWN_DATA_SERVICE, every one at once, each pointing at its
 * relationship (A1).
 * @param {import('mongodb').Db} db
 * @param {Record<string, unknown>} set the fields the change sets, by the
 *   names they're saved in
 * @param {Record<string, object>} relationships the request's
 *   relationships, to point at the member at fault
 */
export async function assertDistributionReferencesExist(
  db,
  set,
  relationships
) {
  const [codes, dataService] = await Promise.all([
    databaseCodeErrors(db, set, relationships, DISTRIBUTION_CODES),
    linkErrors(db, set, relationships, {
      field: 'dataServiceId',
      name: DATA_SERVICE,
      code: 'UNKNOWN_DATA_SERVICE',
      find: findDataServices
    })
  ])
  const errors = [...codes, ...dataService]

  // At most 6: one for each link
  if (errors.length > 0) {
    throw jsonApiError(errors)
  }
}
