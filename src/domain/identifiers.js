import { DATA_ASSET_IDENTIFIER_PATTERN } from '#/common/constants/patterns.js'

const PREFIX = 'DA'
const ALPHABET = '123456789ABCDEFGHJKMNOPQRSTUVWXYZ'
const BASE = ALPHABET.length
const CHARACTER_COUNT = 5

export const FIRST_IDENTIFIER_POSITION = 0

export const LAST_IDENTIFIER_POSITION = BASE ** CHARACTER_COUNT - 1

export function isDataAssetIdentifier(value) {
  return typeof value === 'string' && DATA_ASSET_IDENTIFIER_PATTERN.test(value)
}

export function identifierAt(position) {
  if (
    !Number.isInteger(position) ||
    position < FIRST_IDENTIFIER_POSITION ||
    position > LAST_IDENTIFIER_POSITION
  ) {
    throw new RangeError(
      `A data asset identifier's position is a whole number from ${FIRST_IDENTIFIER_POSITION} to ${LAST_IDENTIFIER_POSITION}`
    )
  }

  let characters = ''
  let rest = position

  for (let written = 0; written < CHARACTER_COUNT; written++) {
    characters = ALPHABET[rest % BASE] + characters
    rest = Math.floor(rest / BASE)
  }

  return PREFIX + characters
}

export function positionOf(identifier) {
  if (!isDataAssetIdentifier(identifier)) {
    throw new TypeError('Not a data asset identifier')
  }

  let position = 0

  for (const character of identifier.slice(PREFIX.length)) {
    position = position * BASE + ALPHABET.indexOf(character)
  }

  return position
}

export function identifierAfter(identifier) {
  const next = positionOf(identifier) + 1
  return next > LAST_IDENTIFIER_POSITION ? null : identifierAt(next)
}
