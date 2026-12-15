import {
  MAX_ADDRESS_LENGTH,
  MAX_CODE_LENGTH,
  MAX_NAME_LENGTH,
  MAX_TEXT_LENGTH
} from '#/common/constants/limits.js'
import {
  CODE_PATTERN,
  LOWER_CASE_UUID_TEXT
} from '#/common/constants/patterns.js'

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

export function oneOf(values) {
  return { bsonType: 'string', enum: [...values] }
}

export function matching(pattern) {
  return { bsonType: 'string', pattern: pattern.source }
}

export function listOf(items, limits = {}) {
  return { bsonType: 'array', items, ...limits }
}

export function documentWith({ required, properties }) {
  return {
    bsonType: 'object',
    required: [...required],
    additionalProperties: false,
    properties
  }
}

const userId = {
  bsonType: 'string',
  pattern: `^(?:system|${LOWER_CASE_UUID_TEXT})$`
}

export const createdAttributes = {
  systemCreatedDateTime: date,
  systemCreatedByUserId: userId
}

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
