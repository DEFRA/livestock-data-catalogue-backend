import Joi from 'joi'

import { errorObject, jsonApiError } from '#/json-api/errors.js'

const TYPE_POINTER = '/data/type'
const ID_POINTER = '/data/id'

export function newResourceDocument(
  attributes,
  relationships,
  { relationshipsRequired = true } = {}
) {
  const relationshipsSchema = relationships && Joi.object(relationships)

  return Joi.object({
    data: Joi.object({
      type: Joi.string().required(),
      id: Joi.any(),
      attributes: Joi.object(attributes).required(),
      ...(relationshipsSchema && {
        relationships: relationshipsRequired
          ? relationshipsSchema.required()
          : relationshipsSchema
      })
    }).required()
  }).required()
}

export function newResourceContent({ data }, type) {
  if (data.type !== type) {
    throw jsonApiError([
      errorObject('ID_MISMATCH', { source: { pointer: TYPE_POINTER } })
    ])
  }

  if (Object.hasOwn(data, 'id')) {
    throw jsonApiError([
      errorObject('READ_ONLY', { source: { pointer: ID_POINTER } })
    ])
  }

  return {
    attributes: data.attributes,
    relationships: data.relationships ?? {}
  }
}

export function attributesOfNewResource(document, type) {
  return newResourceContent(document, type).attributes
}
