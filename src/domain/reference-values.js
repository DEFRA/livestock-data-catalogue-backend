import { CODE_PATTERN } from '#/common/constants/patterns.js'

// The ways data is delivered, which S08 says belong to Distribution Type,
// so none of them can be added as a Data Asset Type (rules, section 5.1)
const DELIVERY_MECHANISM_CODES = new Set([
  'API',
  'EVENT_STREAM',
  'FILE',
  'DATABASE_VIEW'
])

/**
 * Whether a code is a delivery mechanism: "delivery mechanisms belong to
 * Distribution Type" (S08).
 * @param {string} code
 * @returns {boolean}
 */
export function isDeliveryMechanism(code) {
  return DELIVERY_MECHANISM_CODES.has(code)
}

/**
 * What 404 UNKNOWN_CODE says about a code that isn't in its list, in the
 * stories' words, such as `"SECRETIVE" is not a recognised Security
 * Classification` (S25). Only a well-formed code is repeated back: routes
 * check the format first, so this is a second line of defence.
 * @param {string} code
 * @param {string} listName such as `Security Classification`
 * @returns {string}
 */
export function unknownCodeDetail(code, listName) {
  return CODE_PATTERN.test(code)
    ? `"${code}" is not a recognised ${listName}`
    : `The ${listName} is not recognised`
}
