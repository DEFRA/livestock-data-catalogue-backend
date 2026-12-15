export const CODE_PATTERN = /^[A-Z\d]+(?:[_-][A-Z\d]+)*$/

export const DATA_ASSET_IDENTIFIER_PATTERN = /^DA[1-9A-HJKM-Z]{5}$/

export const LOWER_CASE_UUID_TEXT = String.raw`[\da-f]{8}-[\da-f]{4}-[\da-f]{4}-[\da-f]{4}-[\da-f]{12}`
export const LOWER_CASE_UUID_PATTERN = new RegExp(`^${LOWER_CASE_UUID_TEXT}$`)

export const WEB_ADDRESS_PATTERN =
  /^https?:\/\/[A-Za-z\d.-]+(?::\d{1,5})?(?:[/?#][\x21-\x7E]*)?$/

export const WEB_ADDRESS_SCHEMES = Object.freeze(['https', 'http'])
export const BROKER_ADDRESS_SCHEMES = Object.freeze([
  ...WEB_ADDRESS_SCHEMES,
  'amqps',
  'amqp',
  'mqtts',
  'mqtt',
  'kafka'
])

export const BROKEN_PERCENT_ENCODING_PATTERN = /%(?![\dA-Fa-f]{2})/

export const RESOURCE_TYPE_PATTERN = /^[a-z][A-Za-z]*$/
