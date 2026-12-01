import { acceptsJsonApi, isJsonApiContentType } from './media-type.js'

describe('#media-type', () => {
  test('does not treat a missing Content-Type as JSON:API', () => {
    expect(isJsonApiContentType(undefined)).toBe(false)
  })

  test('treats a whitespace-only Accept header as accepting anything', () => {
    expect(acceptsJsonApi('  ')).toBe(true)
  })

  test('ignores parameters after the weight, as they are not media type parameters', () => {
    expect(acceptsJsonApi('application/vnd.api+json; q=1; charset=utf-8')).toBe(
      true
    )
  })
})
