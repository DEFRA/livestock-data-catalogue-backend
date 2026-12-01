import Joi from 'joi'

import { notRemovable } from '#/json-api/request-fields.js'

/**
 * The Joi schema for a to-one relationship in a request body:
 * `{ data: { type, id } }`, with the related resource's type. A linkage of
 * another type gets 400 INVALID_FORMAT. A `null` linkage removes the link
 * when it's `removable`; otherwise it gets 400 REQUIRED, as a missing one
 * does.
 * @param {string} type the related resource's type, such as `organisations`
 * @param {Joi.Schema} id the rules for the linkage's `id`
 * @param {{ removable?: boolean }} [options]
 * @returns {Joi.ObjectSchema}
 */
export function toOneRelationship(type, id, { removable = false } = {}) {
  const linkage = Joi.object({
    type: Joi.string().valid(type).required(),
    id: id.required()
  })

  return Joi.object({
    data: removable
      ? linkage.allow(null).required()
      : notRemovable(linkage).required()
  })
}

/**
 * The `id` a to-one relationship links to: text, `null` when the request
 * removes the link, or `undefined` when it doesn't send the relationship.
 * @param {Record<string, { data: { id: string } | null }>} relationships
 * @param {string} name
 * @returns {string | null | undefined}
 */
export function linkedId(relationships, name) {
  const relationship = relationships[name]
  return relationship && (relationship.data?.id ?? null)
}
