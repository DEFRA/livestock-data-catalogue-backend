import Joi from 'joi'

import { DATA_ASSET_IDENTIFIER_PATTERN } from '#/common/constants/patterns.js'
import { collectionNames } from '#/database/collection-names.js'
import { newResourceContent } from '#/json-api/new-resource.js'
import { toOneRelationship } from '#/json-api/relationships.js'
import { requestFields } from '#/json-api/request-fields.js'

// What a request to Publish, Deprecate or Retire a data asset may send
// (API, section 6.1). Each is a JSON:API document whose `type` names the
// action, with nothing else unless the action takes it, so an unknown
// member gets 400 UNKNOWN_MEMBER. A client-generated `id` is let through,
// so the route can refuse it with 403 READ_ONLY.

/** The `include` query parameter an action takes (API, section 6.1). */
export const ACTION_QUERY = Joi.object({
  include: Joi.string().valid('dataAsset')
})

/**
 * Whether an action's response should include the changed data asset.
 * @param {{ include?: string }} query validated by `ACTION_QUERY`
 * @returns {boolean}
 */
export function includesDataAsset(query) {
  return query.include === 'dataAsset'
}

/**
 * The Joi schema for an action's document: `data`, with a `type` and any
 * `id`, and these members.
 * @param {Record<string, Joi.Schema>} [members] such as `attributes`
 * @returns {Joi.ObjectSchema}
 */
export function actionDocument(members = {}) {
  return Joi.object({
    data: Joi.object({
      type: Joi.string().required(),
      id: Joi.any(),
      ...members
    }).required()
  }).required()
}

/** The Joi schema for Publish, which takes no members. */
export const PUBLICATION = actionDocument()

/** Where a deprecation names its replacement. */
export const REPLACEMENT = 'replacement'

/**
 * The Joi schema for Deprecate: the relationship `replacement`, a data
 * asset by its identifier or `null` for none, which must be sent (400
 * REQUIRED). An identifier in the wrong format gets 400 INVALID_FORMAT.
 */
export const DEPRECATION = actionDocument({
  relationships: Joi.object({
    [REPLACEMENT]: toOneRelationship(
      collectionNames.dataAssets,
      Joi.string().pattern(DATA_ASSET_IDENTIFIER_PATTERN),
      { removable: true }
    ).required()
  }).required()
})

/** Where a retirement records the Deletion Date. */
export const DELETION_DATE = 'deletionDate'

/**
 * The Joi schema for Retire: optionally the attribute `deletionDate`, a
 * date as YYYY-MM-DD (400 NOT_A_DATE or NOT_A_REAL_DATE otherwise).
 */
export const RETIREMENT = actionDocument({
  attributes: Joi.object({ [DELETION_DATE]: requestFields.businessDate })
})

/**
 * The attributes and relationships of an action's document: a `type` that
 * isn't the action's gets 409 ID_MISMATCH, then any `id` 403 READ_ONLY
 * (rules, section 5.3; JSON:API 1.1).
 * @param {{ data: { type: string, id?: unknown, attributes?: object, relationships?: object } }} document
 * @param {'publications' | 'deprecations' | 'retirements'} type
 * @returns {{ attributes: object, relationships: object }}
 */
export function actionContent(document, type) {
  const { attributes, relationships } = newResourceContent(document, type)
  return { attributes: attributes ?? {}, relationships }
}
