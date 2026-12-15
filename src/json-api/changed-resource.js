import Joi from 'joi'

import { errorObject, jsonApiError } from '#/json-api/errors.js'

const TYPE_POINTER = '/data/type'
const ID_POINTER = '/data/id'
const ID_MISMATCH_DETAIL = 'The id does not match the address'

export function changedResourceDocument({ attributes, relationships }) {
  return Joi.object({
    data: Joi.object({
      type: Joi.string().required(),
      id: Joi.string().required(),
      attributes: Joi.object(attributes),
      relationships: Joi.object(relationships)
    }).required()
  }).required()
}

export function changeContent({ data }, { type, id }) {
  if (data.type !== type) {
    throw jsonApiError([
      errorObject('ID_MISMATCH', { source: { pointer: TYPE_POINTER } })
    ])
  }

  if (data.id !== id) {
    throw jsonApiError([
      errorObject('ID_MISMATCH', {
        detail: ID_MISMATCH_DETAIL,
        source: { pointer: ID_POINTER }
      })
    ])
  }

  return {
    attributes: data.attributes ?? {},
    relationships: data.relationships ?? {}
  }
}
