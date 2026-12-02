import {
  FIRST_IDENTIFIER_POSITION,
  LAST_IDENTIFIER_POSITION,
  identifierAfter,
  identifierAt,
  isDataAssetIdentifier,
  positionOf
} from '#/domain/identifiers.js'

describe('#data asset identifiers', () => {
  describe('S05: Data Asset Identifiers are issued in sequence', () => {
    test.each([
      ['DA11111', 'DA11112'],
      ['DA11119', 'DA1111A'],
      ['DA1111H', 'DA1111J'],
      ['DA1111K', 'DA1111M'],
      ['DA1111Z', 'DA11121'],
      ['DA1ZZZZ', 'DA21111'],
      ['DAZZZZY', 'DAZZZZZ']
    ])('the identifier after %s is %s', (identifier, next) => {
      expect(identifierAfter(identifier)).toBe(next)
    })

    test('the first identifier is DA11111', () => {
      expect(identifierAt(FIRST_IDENTIFIER_POSITION)).toBe('DA11111')
    })

    test('the last identifier is DAZZZZZ, at position 39,135,392 (33 to the power 5, less 1)', () => {
      expect(LAST_IDENTIFIER_POSITION).toBe(39_135_392)
      expect(identifierAt(LAST_IDENTIFIER_POSITION)).toBe('DAZZZZZ')
    })

    test('no identifier remains after DAZZZZZ', () => {
      expect(identifierAfter('DAZZZZZ')).toBeNull()
    })

    test.each([
      ['past the last', LAST_IDENTIFIER_POSITION + 1],
      ['before the first', FIRST_IDENTIFIER_POSITION - 1],
      ['not a whole number', 1.5],
      ['not a number', '1']
    ])('has no identifier at a position %s', (_scenario, position) => {
      expect(() => identifierAt(position)).toThrow(RangeError)
    })

    test('never uses I or L, and every identifier is one the address pattern accepts', () => {
      const positions = [
        0,
        8,
        9,
        32,
        33,
        1088,
        LAST_IDENTIFIER_POSITION - 1,
        LAST_IDENTIFIER_POSITION
      ]

      for (const position of positions) {
        const identifier = identifierAt(position)
        expect(identifier).not.toMatch(/[IL]/)
        expect(isDataAssetIdentifier(identifier)).toBe(true)
        expect(positionOf(identifier)).toBe(position)
      }
    })
  })

  describe('isDataAssetIdentifier', () => {
    test.each([
      ['lower case', 'da11111'],
      ['an I', 'DA1111I'],
      ['an L', 'DA1111L'],
      ['a 0', 'DA11110'],
      ['too short', 'DA1111'],
      ['too long', 'DA111111'],
      ['another prefix', 'DB11111'],
      ['not text', 11111]
    ])('refuses an identifier that is %s', (_scenario, value) => {
      expect(isDataAssetIdentifier(value)).toBe(false)
    })
  })

  test('refuses to find the position of text that is not an identifier', () => {
    expect(() => positionOf('DA1111L')).toThrow(TypeError)
  })
})
