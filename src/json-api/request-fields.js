import Joi from 'joi'

import {
  MAX_ADDRESS_LENGTH,
  MAX_CODE_LENGTH,
  MAX_NAME_LENGTH,
  MAX_TEXT_LENGTH
} from '#/common/constants/limits.js'
import {
  BROKEN_PERCENT_ENCODING_PATTERN,
  CODE_PATTERN,
  WEB_ADDRESS_PATTERN
} from '#/common/constants/patterns.js'

// The Joi error type for an address that isn't an allowed web address. The
// service answers it with 400 INVALID_URI (rules, section 5.1)
export const NOT_A_WEB_ADDRESS = 'string.webAddress'

const WEB_ADDRESS_SCHEMES = ['https', 'http']

// Joi checks the address is a URI, and the patterns hold it to the OpenAPI
// document's narrower `WebAddress`, so every address the service stores
// matches its own contract
const webAddressRules = Joi.string()
  .uri({ scheme: WEB_ADDRESS_SCHEMES })
  .pattern(WEB_ADDRESS_PATTERN)
  .pattern(BROKEN_PERCENT_ENCODING_PATTERN, { invert: true })

function isWebAddress(value) {
  return webAddressRules.validate(value).error === undefined
}

// Text a person typed: trimmed and normalised to Unicode NFC (rules,
// section 5, step 6), so the same name always compares the same
function typedText(maxLength) {
  return Joi.string().trim().normalize('NFC').max(maxLength)
}

/**
 * Joi schemas for the members of a request body, sharing the lengths and
 * patterns the database's validators use (data model, section 1). A
 * route adds `.required()` where a member is needed to save.
 */
export const requestFields = Object.freeze({
  // A code is kept exactly as typed, so it's never trimmed
  code: Joi.string().max(MAX_CODE_LENGTH).pattern(CODE_PATTERN),
  name: typedText(MAX_NAME_LENGTH),
  text: typedText(MAX_TEXT_LENGTH),
  // An `https` or `http` address (BQ24). Other schemes, such as
  // `javascript:`, are refused, so no address the service stores can run
  // a script where it's shown as a link
  webAddress: Joi.string()
    .trim()
    .max(MAX_ADDRESS_LENGTH)
    .custom((value, helpers) =>
      isWebAddress(value) ? value : helpers.error(NOT_A_WEB_ADDRESS)
    )
    .messages({ [NOT_A_WEB_ADDRESS]: '{{#label}} must be a web address' })
})
