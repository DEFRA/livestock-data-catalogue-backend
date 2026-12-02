// Patterns for values the catalogue stores (data model, section 1). The
// API's Joi schemas and the database's validators share them, so they can
// never disagree.

// A code: capital letters and digits, joined by `_` or `-`, such as
// `GB-ENG` or `DATA_OWNER`
export const CODE_PATTERN = /^[A-Z\d]+(?:[_-][A-Z\d]+)*$/

// A data asset identifier, such as DA11111 (S05): `DA` and 5 characters
// from the digits 1 to 9 and the letters A to Z without I and L
export const DATA_ASSET_IDENTIFIER_PATTERN = /^DA[1-9A-HJKM-Z]{5}$/

// A UUID as lower-case text, such as an internal ID in the API or a
// Microsoft Entra Object ID. The text form lets other patterns include it
export const LOWER_CASE_UUID_TEXT = String.raw`[\da-f]{8}-[\da-f]{4}-[\da-f]{4}-[\da-f]{4}-[\da-f]{12}`
export const LOWER_CASE_UUID_PATTERN = new RegExp(`^${LOWER_CASE_UUID_TEXT}$`)

// A web address the catalogue stores, as the OpenAPI document's `WebAddress`
// schema says (BQ24): the `https` or `http` scheme, an ASCII host with no
// user name or password before it, an optional port, and then only
// printable ASCII
export const WEB_ADDRESS_PATTERN =
  /^https?:\/\/[A-Za-z\d.-]+(?::\d{1,5})?(?:[/?#][\x21-\x7E]*)?$/

// The schemes an address the catalogue stores may use (BQ24): `https` or
// `http`. A broker reference is shown as text, never as a link, so it may
// also use a message broker's scheme, as S18's `amqps://broker.example.gov.uk`
// does (A2)
export const WEB_ADDRESS_SCHEMES = Object.freeze(['https', 'http'])
export const BROKER_ADDRESS_SCHEMES = Object.freeze([
  ...WEB_ADDRESS_SCHEMES,
  'amqps',
  'amqp',
  'mqtts',
  'mqtt',
  'kafka'
])

// A `%` that isn't followed by 2 hexadecimal digits, which a URI never holds
export const BROKEN_PERCENT_ENCODING_PATTERN = /%(?![\dA-Fa-f]{2})/

// A JSON:API resource type, such as `people` or `organisations`: a
// lower-case letter, then letters only (OpenAPI `AnyResourceLinkage`)
export const RESOURCE_TYPE_PATTERN = /^[a-z][A-Za-z]*$/
