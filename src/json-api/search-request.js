import Joi from 'joi'

import { newResourceContent } from '#/json-api/new-resource.js'
import { requestFields } from '#/json-api/request-fields.js'

export const SEARCH_REQUEST_DOCUMENT = Joi.object({
  data: Joi.object({
    type: Joi.string().required(),
    attributes: Joi.object({
      searchText: requestFields.searchText.required()
    }).required()
  }).required()
}).required()

export function searchTextOf(document, type) {
  return newResourceContent(document, type).attributes.searchText
}
