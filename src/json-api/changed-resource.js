import Joi from 'joi'

import { errorObject, jsonApiError } from '#/json-api/errors.js'

const TYPE_POINTER = '/data/type'
const ID_POINTER = '/data/id'
const ID_MISMATCH_DETAIL = 'The id does not match the address'

/**
 * The Joi schema for a JSON:API document that changes a resource (PATCH):
 * `data`, with a `type`, an `id` and only the members to change, and
 * nothing else, so an unknown member is refused, never ignored.
 * @param {{ attributes: Record<string, Joi.Schema>, relationships: Record<string, Joi.Schema> }} members
 * @returns {Joi.ObjectSchema}
 */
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

/**
 * The attributes and relationships a change sends, from a document Joi has
 * validated. A `type` or an `id` that isn't the address's gets 409
 * ID_MISMATCH, as JSON:API requires (rules, section 5).
 * @param {{ data: { type: string, id: string, attributes?: object, relationships?: object } }} document
 * @param {{ type: string, id: string }} address the resource type and ID in the address
 * @returns {{ attributes: object, relationships: object }}
 */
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
