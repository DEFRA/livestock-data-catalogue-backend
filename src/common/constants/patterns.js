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
