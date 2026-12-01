import Joi from 'joi'

import { newResourceContent } from '#/json-api/new-resource.js'
import { requestFields } from '#/json-api/request-fields.js'

/**
 * The Joi schema for a search sent by POST, so the words never appear in an
 * address (BD17): `data`, with a `type` and the attribute `searchText`, and
 * nothing else. Nothing is created, so an `id` is an unknown member.
 */
export const SEARCH_REQUEST_DOCUMENT = Joi.object({
  data: Joi.object({
    type: Joi.string().required(),
    attributes: Joi.object({
      searchText: requestFields.searchText.required()
    }).required()
  }).required()
}).required()

/**
 * The tidied search text from a document Joi has validated. A `type` that
 * isn't the address's gets 409 ID_MISMATCH.
 * @param {{ data: { type: string, attributes: { searchText: string } } }} document
 * @param {string} type the search's type, such as `peopleSearches`
 * @returns {string}
 */
export function searchTextOf(document, type) {
  return newResourceContent(document, type).attributes.searchText
}
