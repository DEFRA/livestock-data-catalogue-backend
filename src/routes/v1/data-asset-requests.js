import Joi from 'joi'

import { DATA_ASSET_IDENTIFIER_PATTERN } from '#/common/constants/patterns.js'
import { catalogueRolesOf, roles } from '#/common/constants/roles.js'
import { collectionNames } from '#/database/collection-names.js'
import { errorObject, jsonApiError } from '#/json-api/errors.js'
import { linkedId, toOneRelationship } from '#/json-api/relationships.js'
import { requestFields } from '#/json-api/request-fields.js'
import { publicationStates } from '#/reference-data/internal-codes.js'
import { findPersonIdByEntraObjectId } from '#/repositories/people.js'

const DATA_ASSETS = collectionNames.dataAssets
const ORGANISATION = 'organisation'
const READ_ONLY = 'READ_ONLY'
const PUBLICATION_STATE = 'publicationState'

export const TITLE_NAME_POINTER = '/data/attributes/titleName'

const SERVICE_SET_ATTRIBUTES = Object.freeze({
  acceptanceDate: 'ACCEPTANCE_DATE_IS_SET_ON_PUBLISH',
  metadataDate: READ_ONLY,
  deletionDate: READ_ONLY
})
const READ_ONLY_RELATIONSHIPS = Object.freeze([
  'distributions',
  'governanceAssignments',
  'custodians',
  'dataAssetRelationships'
])

export function letThrough(names) {
  return Object.fromEntries(names.map((name) => [name, Joi.any()]))
}

export const SERVICE_SET_ATTRIBUTE_NAMES = Object.freeze(
  Object.keys(SERVICE_SET_ATTRIBUTES)
)

export const SERVICE_SET_RELATIONSHIP_NAMES = Object.freeze([
  PUBLICATION_STATE,
  ...READ_ONLY_RELATIONSHIPS
])

export const NEW_DATA_ASSET = Joi.object({
  data: Joi.object({
    type: Joi.string().required(),
    id: Joi.any(),
    attributes: Joi.object({
      titleName: requestFields.name.required(),
      description: requestFields.text.required(),
      ...letThrough(SERVICE_SET_ATTRIBUTE_NAMES)
    }).required(),
    relationships: Joi.object({
      [ORGANISATION]: toOneRelationship(
        collectionNames.organisations,
        Joi.string().allow('')
      ).required(),
      ...letThrough(SERVICE_SET_RELATIONSHIP_NAMES)
    }).required()
  }).required()
}).required()

export function refusal(code, pointer) {
  return errorObject(code, { source: { pointer } })
}

export function serviceSetRefusals({ attributes, relationships }) {
  const refusals = Object.entries(SERVICE_SET_ATTRIBUTES)
    .filter(([name]) => Object.hasOwn(attributes, name))
    .map(([name, code]) => refusal(code, `/data/attributes/${name}`))

  if (Object.hasOwn(relationships, PUBLICATION_STATE)) {
    const toPublished =
      relationships[PUBLICATION_STATE]?.data?.id === publicationStates.published
    refusals.push(
      refusal(
        toPublished ? 'USE_PUBLISH' : 'USE_STATE_ACTIONS',
        `/data/relationships/${PUBLICATION_STATE}`
      )
    )
  }

  return [
    ...refusals,
    ...READ_ONLY_RELATIONSHIPS.filter((name) =>
      Object.hasOwn(relationships, name)
    ).map((name) => refusal(READ_ONLY, `/data/relationships/${name}`))
  ]
}

export function newDataAssetContent({ data }) {
  if (data.type !== DATA_ASSETS) {
    throw jsonApiError([refusal('ID_MISMATCH', '/data/type')])
  }

  const refusals = [
    ...(Object.hasOwn(data, 'id')
      ? [refusal('IDENTIFIER_IS_GENERATED', '/data/id')]
      : []),
    ...serviceSetRefusals(data)
  ]

  if (refusals.length > 0) {
    throw jsonApiError(refusals)
  }

  return {
    titleName: data.attributes.titleName,
    description: data.attributes.description,
    organisationId: linkedId(data.relationships, ORGANISATION)
  }
}

export const ADDRESS_PARAMETERS = Joi.object({
  dataAssetIdentifier: Joi.string()
    .pattern(DATA_ASSET_IDENTIFIER_PATTERN)
    .required()
})

export async function catalogueUserOf(
  request,
  { alwaysFindPerson = false } = {}
) {
  const userRoles = catalogueRolesOf(request.auth.credentials.scope)
  const needsPerson =
    alwaysFindPerson ||
    (userRoles.includes(roles.dataSteward) &&
      !userRoles.includes(roles.administrator))
  const personId = needsPerson
    ? await findPersonIdByEntraObjectId(
        request.db,
        request.auth.credentials.user.id
      )
    : null

  return { roles: userRoles, personId }
}
