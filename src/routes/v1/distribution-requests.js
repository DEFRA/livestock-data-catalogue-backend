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

const NAME = 'name'

const ANY_ID = Joi.string().allow('')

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

export const NEW_DISTRIBUTION = newResourceDocument(
  { ...ATTRIBUTES, [NAME]: ATTRIBUTES[NAME].required() },
  RELATIONSHIPS,
  { relationshipsRequired: false }
)

function removable(name, schema) {
  if (name === NAME) {
    return notRemovable(schema)
  }
  return schema.type === 'string' ? removableText(schema) : schema.allow(null)
}

export const DISTRIBUTION_CHANGE = changedResourceDocument({
  attributes: Object.fromEntries(
    Object.entries(ATTRIBUTES).map(([name, schema]) => [
      name,
      removable(name, schema)
    ])
  ),
  relationships: RELATIONSHIPS
})

export const DISTRIBUTION_ADDRESS_PARAMETERS = ADDRESS_PARAMETERS.keys({
  distributionId: Joi.string().pattern(LOWER_CASE_UUID_PATTERN).required()
})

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

export function newDistributionFields(requested) {
  return Object.fromEntries(
    Object.entries(requested).filter(([, value]) => value !== null)
  )
}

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

  if (errors.length > 0) {
    throw jsonApiError(errors)
  }
}
