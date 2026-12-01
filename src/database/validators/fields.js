import {
  MAX_ADDRESS_LENGTH,
  MAX_CODE_LENGTH,
  MAX_NAME_LENGTH,
  MAX_TEXT_LENGTH
} from '#/common/constants/limits.js'
import {
  CODE_PATTERN,
  LOWER_CASE_UUID_PATTERN
} from '#/common/constants/patterns.js'

// Building blocks for the `$jsonSchema` validators (data model, section 5).
// They check BSON types, required fields, unknown fields, patterns and
// lengths. Anything that needs another document or today's date is checked
// by the service.

export const id = { bsonType: 'binData' }
export const date = { bsonType: 'date' }
export const flag = { bsonType: 'bool' }
export const name = { bsonType: 'string', maxLength: MAX_NAME_LENGTH }
export const text = { bsonType: 'string', maxLength: MAX_TEXT_LENGTH }
export const address = { bsonType: 'string', maxLength: MAX_ADDRESS_LENGTH }
export const code = {
  bsonType: 'string',
  maxLength: MAX_CODE_LENGTH,
  pattern: CODE_PATTERN.source
}

/**
 * Text that must be one of a fixed list, such as a code list's codes.
 * @param {ReadonlyArray<string>} values
 */
export function oneOf(values) {
  return { bsonType: 'string', enum: [...values] }
}

/**
 * Text matching a pattern, such as a data asset identifier.
 * @param {RegExp} pattern
 */
export function matching(pattern) {
  return { bsonType: 'string', pattern: pattern.source }
}

/**
 * A list, optionally with a most number of items or no repeats.
 * @param {object} items the schema of each item
 * @param {{ maxItems?: number, uniqueItems?: boolean }} [limits]
 */
export function listOf(items, limits = {}) {
  return { bsonType: 'array', items, ...limits }
}

/**
 * A document, or an embedded one, that refuses any field not listed.
 * MongoDB needs `_id` listed too, on a collection's documents.
 * @param {{ required: string[], properties: object }} shape
 */
export function documentWith({ required, properties }) {
  return {
    bsonType: 'object',
    required: [...required],
    additionalProperties: false,
    properties
  }
}

// Who saved a record: the user's Entra Object ID, in lower case as the
// service reads it from the token, or `system` for seeded values (data
// model, section 3.10). Never a name or anything else
const UUID_TEXT = LOWER_CASE_UUID_PATTERN.source.slice(1, -1)
const userId = { bsonType: 'string', pattern: `^(?:system|${UUID_TEXT})$` }

// Who created a record and when: on every business collection
export const createdAttributes = {
  systemCreatedDateTime: date,
  systemCreatedByUserId: userId
}

// Who last changed a record, when and its revision: on the records that
// can change
export const updatedAttributes = {
  systemUpdatedDateTime: date,
  systemUpdatedByUserId: userId,
  systemRevisionNumber: { bsonType: 'int', minimum: 1 }
}

export const createdAttributeNames = Object.keys(createdAttributes)
export const createdAndUpdatedAttributeNames = [
  ...createdAttributeNames,
  ...Object.keys(updatedAttributes)
]
