import {
  CODE_PATTERN,
  DATA_ASSET_IDENTIFIER_PATTERN,
  LOWER_CASE_UUID_PATTERN
} from '#/common/constants/patterns.js'

describe('#patterns for stored values', () => {
  test.each(['GB-ENG', 'DATA_OWNER', 'OAUTH2', 'A'])(
    'accepts the code %s',
    (code) => {
      expect(code).toMatch(CODE_PATTERN)
    }
  )

  test.each(['gb-eng', 'DATA__OWNER', '_DATA', 'DATA-', 'DATA OWNER', ''])(
    'refuses %j as a code',
    (code) => {
      expect(code).not.toMatch(CODE_PATTERN)
    }
  )

  test.each(['DA11111', 'DA1111A', 'DA1111M', 'DAZZZZZ'])(
    'accepts the data asset identifier %s',
    (identifier) => {
      expect(identifier).toMatch(DATA_ASSET_IDENTIFIER_PATTERN)
    }
  )

  test.each(['DA01111', 'DA1111I', 'DA1111L', 'da11111', 'DA111111', 'DA1111'])(
    'refuses %s as a data asset identifier',
    (identifier) => {
      expect(identifier).not.toMatch(DATA_ASSET_IDENTIFIER_PATTERN)
    }
  )

  test('accepts a lower-case UUID and refuses capitals or other text', () => {
    expect('aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee').toMatch(
      LOWER_CASE_UUID_PATTERN
    )
    expect('AAAAAAAA-BBBB-4CCC-8DDD-EEEEEEEEEEEE').not.toMatch(
      LOWER_CASE_UUID_PATTERN
    )
    expect('aaaaaaaabbbb4ccc8dddeeeeeeeeeeee').not.toMatch(
      LOWER_CASE_UUID_PATTERN
    )
  })
})
