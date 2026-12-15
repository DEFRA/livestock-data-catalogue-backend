import Joi from 'joi'

import { notRemovable, reportAs } from '#/json-api/request-fields.js'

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

export function linkedIds(relationships, name) {
  const relationship = relationships[name]
  return relationship && [...new Set(relationship.data.map(({ id }) => id))]
}

export function linkedId(relationships, name) {
  const relationship = relationships[name]
  return relationship && (relationship.data?.id ?? null)
}
