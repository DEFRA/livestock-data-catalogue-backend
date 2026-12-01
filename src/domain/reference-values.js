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
