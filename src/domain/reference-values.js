import { CODE_PATTERN } from '#/common/constants/patterns.js'

const DELIVERY_MECHANISM_CODES = new Set([
  'API',
  'EVENT_STREAM',
  'FILE',
  'DATABASE_VIEW'
])

export function isDeliveryMechanism(code) {
  return DELIVERY_MECHANISM_CODES.has(code)
}

export function unknownCodeDetail(code, listName) {
  return CODE_PATTERN.test(code)
    ? `"${code}" is not a recognised ${listName}`
    : `The ${listName} is not recognised`
}
