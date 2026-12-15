import Joi from 'joi'

import { DATA_ASSET_IDENTIFIER_PATTERN } from '#/common/constants/patterns.js'
import { collectionNames } from '#/database/collection-names.js'
import { newResourceContent } from '#/json-api/new-resource.js'
import { toOneRelationship } from '#/json-api/relationships.js'
import { requestFields } from '#/json-api/request-fields.js'

export const ACTION_QUERY = Joi.object({
  include: Joi.string().valid('dataAsset')
})

export function includesDataAsset(query) {
  return query.include === 'dataAsset'
}

export function actionDocument(members = {}) {
  return Joi.object({
    data: Joi.object({
      type: Joi.string().required(),
      id: Joi.any(),
      ...members
    }).required()
  }).required()
}

export const PUBLICATION = actionDocument()

export const REPLACEMENT = 'replacement'

export const DEPRECATION = actionDocument({
  relationships: Joi.object({
    [REPLACEMENT]: toOneRelationship(
      collectionNames.dataAssets,
      Joi.string().pattern(DATA_ASSET_IDENTIFIER_PATTERN),
      { removable: true }
    ).required()
  }).required()
})

export const DELETION_DATE = 'deletionDate'

export const RETIREMENT = actionDocument({
  attributes: Joi.object({ [DELETION_DATE]: requestFields.businessDate })
})

export function actionContent(document, type) {
  const { attributes, relationships } = newResourceContent(document, type)
  return { attributes: attributes ?? {}, relationships }
}
