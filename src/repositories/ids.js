import { randomUUID } from 'node:crypto'

import { UUID } from 'mongodb'

import { LOWER_CASE_UUID_PATTERN } from '#/common/constants/patterns.js'

export function newId() {
  return new UUID(randomUUID())
}

export function idFromText(text) {
  if (typeof text !== 'string' || !LOWER_CASE_UUID_PATTERN.test(text)) {
    throw new TypeError('An internal ID must be a UUID in lower-case text')
  }

  return new UUID(text)
}

export function idToText(id) {
  if (!(id instanceof UUID)) {
    throw new TypeError('An internal ID must be a BSON UUID')
  }

  return id.toHexString()
}
