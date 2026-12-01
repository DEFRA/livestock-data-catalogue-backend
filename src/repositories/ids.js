import { randomUUID } from 'node:crypto'

import { UUID } from 'mongodb'

import { LOWER_CASE_UUID_PATTERN } from '#/common/constants/patterns.js'

/**
 * A new internal ID: a random version 4 UUID from Node's cryptographically
 * secure generator, stored as a BSON UUID (binary subtype 4).
 * @returns {UUID}
 */
export function newId() {
  return new UUID(randomUUID())
}

/**
 * The internal ID for lower-case UUID text, as the API shows it. Routes
 * validate IDs before they reach a repository, so anything else is a coding
 * mistake and throws.
 * @param {string} text
 * @returns {UUID}
 */
export function idFromText(text) {
  if (typeof text !== 'string' || !LOWER_CASE_UUID_PATTERN.test(text)) {
    throw new TypeError('An internal ID must be a UUID in lower-case text')
  }

  return new UUID(text)
}

/**
 * An internal ID as the API shows it: lower-case UUID text.
 * @param {UUID} id
 * @returns {string}
 */
export function idToText(id) {
  if (!(id instanceof UUID)) {
    throw new TypeError('An internal ID must be a BSON UUID')
  }

  return id.toHexString()
}
