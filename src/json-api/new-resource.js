import Joi from 'joi'

import { errorObject, jsonApiError } from '#/json-api/errors.js'

const TYPE_POINTER = '/data/type'
const ID_POINTER = '/data/id'

/**
 * The Joi schema for a JSON:API document that creates a resource: `data`,
 * with a `type`, these attributes and, for a resource that has them, these
 * relationships, and nothing else, so an unknown member is refused, never
 * ignored. A client-generated `id` is let through, so the route can refuse
 * it with 403 READ_ONLY, as JSON:API asks.
 * @param {Record<string, Joi.Schema>} attributes
 * @param {Record<string, Joi.Schema>} [relationships]
 * @param {{ relationshipsRequired?: boolean }} [options] whether
 *   `relationships` must be sent: not when none of them is needed
 * @returns {Joi.ObjectSchema}
 */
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

/**
 * The attributes and relationships of a new resource, from a document Joi
 * has validated. A `type` that isn't the address's gets 409 ID_MISMATCH,
 * then any `id` gets 403 READ_ONLY, because the service sets every ID
 * (rules, sections 5 and 5.3; JSON:API 1.1).
 * @param {{ data: { type: string, id?: unknown, attributes: object, relationships?: object } }} document
 * @param {string} type the resource type the address takes
 * @returns {{ attributes: object, relationships: object }}
 */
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

/**
 * The attributes of a new resource, checked as `newResourceContent` does.
 * @param {{ data: { type: string, id?: unknown, attributes: object } }} document
 * @param {string} type the resource type the address takes
 * @returns {object}
 */
export function attributesOfNewResource(document, type) {
  return newResourceContent(document, type).attributes
}
