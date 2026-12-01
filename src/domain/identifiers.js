import { DATA_ASSET_IDENTIFIER_PATTERN } from '#/common/constants/patterns.js'

// Data asset identifiers (S05; rules, section 7). Position n, from 0, is
// written in base 33 with this alphabet, the digits 1 to 9 and the letters
// A to Z without I and L, as 5 characters after `DA`. So position 0 is
// DA11111 and the last, 33^5 - 1, is DAZZZZZ. The pattern in
// `DATA_ASSET_IDENTIFIER_PATTERN` allows exactly these characters.

const PREFIX = 'DA'
const ALPHABET = '123456789ABCDEFGHJKMNOPQRSTUVWXYZ'
const BASE = ALPHABET.length
const CHARACTER_COUNT = 5

/** The position of the first identifier, DA11111. */
export const FIRST_IDENTIFIER_POSITION = 0

/** The position of the last identifier, DAZZZZZ: 39,135,392. */
export const LAST_IDENTIFIER_POSITION = BASE ** CHARACTER_COUNT - 1

/**
 * Whether text is a data asset identifier, such as DA11111. Anything else in
 * an address gets 404, the same as an unknown identifier.
 * @param {unknown} value
 * @returns {boolean}
 */
export function isDataAssetIdentifier(value) {
  return typeof value === 'string' && DATA_ASSET_IDENTIFIER_PATTERN.test(value)
}

/**
 * The identifier at a position in the sequence.
 * @param {number} position a whole number from 0 to `LAST_IDENTIFIER_POSITION`
 * @returns {string}
 * @throws {RangeError} for any other position: no identifier is left
 */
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

/**
 * The position of an identifier in the sequence.
 * @param {string} identifier such as DA11111
 * @returns {number}
 * @throws {TypeError} if it isn't a data asset identifier
 */
export function positionOf(identifier) {
  if (!isDataAssetIdentifier(identifier)) {
    throw new TypeError('Not a data asset identifier')
  }

  return [...identifier.slice(PREFIX.length)].reduce(
    (position, character) => position * BASE + ALPHABET.indexOf(character),
    0
  )
}

/**
 * The identifier issued after this one, or `null` after DAZZZZZ, when none
 * remain (S05: "no Data Asset Identifiers remain").
 * @param {string} identifier
 * @returns {string | null}
 */
export function identifierAfter(identifier) {
  const next = positionOf(identifier) + 1
  return next > LAST_IDENTIFIER_POSITION ? null : identifierAt(next)
}
