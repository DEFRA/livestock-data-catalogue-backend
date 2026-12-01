import { UUID } from 'mongodb'

import { idFromText, idToText, newId } from '#/repositories/ids.js'

const EXAMPLE_ID_TEXT = 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee'

describe('#internal IDs', () => {
  test('makes a new version 4 UUID, stored as BSON binary subtype 4', () => {
    const id = newId()

    expect(id).toBeInstanceOf(UUID)
    expect(id.sub_type).toBe(UUID.SUBTYPE_UUID)
    expect(idToText(id)).toMatch(
      /^[\da-f]{8}-[\da-f]{4}-4[\da-f]{3}-[89ab][\da-f]{3}-[\da-f]{12}$/
    )
  })

  test('never makes the same ID twice', () => {
    const ids = new Set(Array.from({ length: 100 }, () => idToText(newId())))

    expect(ids.size).toBe(100)
  })

  test('reads an ID from lower-case UUID text and shows it the same way', () => {
    const id = idFromText(EXAMPLE_ID_TEXT)

    expect(id).toBeInstanceOf(UUID)
    expect(idToText(id)).toBe(EXAMPLE_ID_TEXT)
  })

  test.each([
    ['capitals', EXAMPLE_ID_TEXT.toUpperCase()],
    ['no hyphens', EXAMPLE_ID_TEXT.replaceAll('-', '')],
    ['other text', 'not-an-id'],
    ['a number', 42],
    ['nothing', undefined]
  ])('refuses %s as an ID', (_description, text) => {
    expect(() => idFromText(text)).toThrow(
      'An internal ID must be a UUID in lower-case text'
    )
  })

  test('refuses to show anything other than a BSON UUID as an ID', () => {
    expect(() => idToText(EXAMPLE_ID_TEXT)).toThrow(
      'An internal ID must be a BSON UUID'
    )
  })
})
