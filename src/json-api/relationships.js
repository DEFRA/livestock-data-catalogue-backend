import Joi from 'joi'

import { notRemovable, reportAs } from '#/json-api/request-fields.js'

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
 * The Joi schema for a to-many relationship in a request body:
 * `{ data: [{ type, id }, …] }`, with the related resources' type, which a
 * change replaces in full (API, section 4.1). An empty list removes every
 * link. A list longer than `maxItems` gets 400 TOO_MANY_ITEMS, or the Joi
 * error type `tooManyType` gives, so its error can use the story's words.
 * @param {string} type the related resources' type, such as `categories`
 * @param {Joi.Schema} id the rules for each linkage's `id`
 * @param {{ maxItems: number, tooManyType?: string }} limit
 * @returns {Joi.ObjectSchema}
 */
export function toManyRelationship(type, id, { maxItems, tooManyType }) {
  const linkage = Joi.object({
    type: Joi.string().valid(type).required(),
    id: id.required()
  })
  const list = Joi.array().items(linkage).max(maxItems)
  const data = tooManyType
    ? list
        .messages({ [tooManyType]: '{{#label}} has too many items' })
        .error(reportAs({ 'array.max': tooManyType }))
    : list

  return Joi.object({ data: data.required() })
}

/**
 * The IDs a to-many relationship links to, each once, in the order first
 * given, or `undefined` when the request doesn't send the relationship.
 * Repeats are saved once, with no error (rules, section 5, step 6).
 * @param {Record<string, { data: { id: string }[] }>} relationships
 * @param {string} name
 * @returns {string[] | undefined}
 */
export function linkedIds(relationships, name) {
  const relationship = relationships[name]
  return relationship && [...new Set(relationship.data.map(({ id }) => id))]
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
