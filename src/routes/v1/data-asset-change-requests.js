import Joi from 'joi'

import { httpStatus } from '#/common/constants/http-status.js'
import {
  MAX_DATA_ASSET_LIST_ITEMS,
  MAX_REFERENCE_LIST_VALUES
} from '#/common/constants/limits.js'
import { collectionNames } from '#/database/collection-names.js'
import { CHANGEABLE_MEMBERS } from '#/domain/data-asset-changes.js'
import { changedResourceDocument } from '#/json-api/changed-resource.js'
import { errorObject, jsonApiError } from '#/json-api/errors.js'
import {
  linkedId,
  linkedIds,
  toManyRelationship,
  toOneRelationship
} from '#/json-api/relationships.js'
import {
  TOO_MANY_KEYWORDS,
  notRemovable,
  removableText,
  requestFields
} from '#/json-api/request-fields.js'
import { businessDateFromText } from '#/repositories/business-dates.js'
import {
  SERVICE_SET_ATTRIBUTE_NAMES,
  SERVICE_SET_RELATIONSHIP_NAMES,
  letThrough,
  serviceSetRefusals
} from '#/routes/v1/data-asset-requests.js'

const DATA_ASSETS = collectionNames.dataAssets
const ORGANISATION = 'organisation'
const LIST = 'list'

const DATE_ATTRIBUTES = Object.freeze([
  'creationDate',
  'modificationDate',
  'validFromDate',
  'validToDate',
  'coverageStartDate',
  'coverageEndDate',
  'lastReviewedDate',
  'nextReviewDate'
])

const ANY_ID = Joi.string().allow('')

function removableDate() {
  return requestFields.businessDate.allow(null)
}

function removableLink(type, id) {
  return toOneRelationship(type, id, { removable: true })
}

export const DATA_ASSET_CHANGE = changedResourceDocument({
  attributes: {
    titleName: notRemovable(requestFields.name),
    description: notRemovable(requestFields.text),
    accessRightsDescription: removableText(requestFields.text),
    provenanceDescription: removableText(requestFields.text),
    spatialCoverageDescription: removableText(requestFields.text),
    versionNumber: removableText(requestFields.name),
    ...Object.fromEntries(
      DATE_ATTRIBUTES.map((name) => [name, removableDate()])
    ),
    reviewFrequencyMonthQuantity: requestFields.reviewFrequency.allow(null),
    ...letThrough(SERVICE_SET_ATTRIBUTE_NAMES)
  },
  relationships: {
    dataAssetType: removableLink('dataAssetTypes', requestFields.code),
    domain: removableLink('domains', requestFields.code),
    lifecycleState: removableLink(
      'dataAssetLifecycleStates',
      requestFields.code
    ),
    updateFrequency: removableLink('updateFrequencies', requestFields.code),
    creator: removableLink('people', ANY_ID),
    lastReviewedBy: removableLink('people', ANY_ID),
    approvedBy: removableLink('people', ANY_ID),
    deliveryGroup: removableLink('deliveryGroups', ANY_ID),
    informationAsset: removableLink('informationAssets', ANY_ID),
    categories: toManyRelationship('categories', requestFields.code, {
      maxItems: MAX_REFERENCE_LIST_VALUES
    }),
    keywords: toManyRelationship('keywords', ANY_ID, {
      maxItems: MAX_DATA_ASSET_LIST_ITEMS.keywordIds,
      tooManyType: TOO_MANY_KEYWORDS
    }),
    jurisdictions: toManyRelationship('jurisdictions', requestFields.code, {
      maxItems: MAX_REFERENCE_LIST_VALUES
    }),
    ...letThrough([ORGANISATION, ...SERVICE_SET_RELATIONSHIP_NAMES])
  }
})

function conflict(code, pointer) {
  return jsonApiError([
    errorObject(code, {
      status: httpStatus.conflict,
      source: { pointer }
    })
  ])
}

export function dataAssetChangeContent({ data }, identifier) {
  if (data.type !== DATA_ASSETS) {
    throw jsonApiError([
      errorObject('ID_MISMATCH', { source: { pointer: '/data/type' } })
    ])
  }
  if (data.id !== identifier) {
    throw conflict('IDENTIFIER_IS_GENERATED', '/data/id')
  }

  const attributes = data.attributes ?? {}
  const relationships = data.relationships ?? {}
  const refusals = [
    ...serviceSetRefusals({ attributes, relationships }),
    ...(Object.hasOwn(relationships, ORGANISATION)
      ? [
          errorObject('OWNING_ORGANISATION_IS_FIXED', {
            source: { pointer: `/data/relationships/${ORGANISATION}` }
          })
        ]
      : [])
  ]

  if (refusals.length > 0) {
    throw jsonApiError(refusals)
  }

  return { attributes, relationships }
}

function storedAttribute(name, value) {
  if (value === null || value === '') {
    return null
  }
  return DATE_ATTRIBUTES.includes(name) ? businessDateFromText(value) : value
}

export function requestedDataAssetFields({ attributes, relationships }) {
  const requested = {}

  for (const { name, field, kind } of CHANGEABLE_MEMBERS) {
    if (Object.hasOwn(attributes, name)) {
      requested[field] = storedAttribute(name, attributes[name])
      continue
    }
    if (Object.hasOwn(relationships, name)) {
      requested[field] =
        kind === LIST
          ? linkedIds(relationships, name)
          : linkedId(relationships, name)
    }
  }

  return requested
}
