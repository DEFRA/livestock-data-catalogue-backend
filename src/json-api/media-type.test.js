import { acceptsJsonApi, isJsonApiContentType } from './media-type.js'

describe('#media-type', () => {
  test('does not treat a missing Content-Type as JSON:API', () => {
    expect(isJsonApiContentType(undefined)).toBe(false)
  })

  test('treats a whitespace-only Accept header as accepting anything', () => {
    expect(acceptsJsonApi('  ')).toBe(true)
  })

  test('does not let a wildcard override JSON:API refused with a weight of 0', () => {
    expect(acceptsJsonApi('application/vnd.api+json; q=0, */*')).toBe(false)
  })

  test('does not let a less specific wildcard override application/* refused with a weight of 0', () => {
    expect(acceptsJsonApi('application/*; q=0, */*')).toBe(false)
  })

  test.each([
    ['a charset', 'application/vnd.api+json; charset=utf-8, */*'],
    ['an extension', 'application/vnd.api+json; ext="x", application/*']
  ])(
    'refuses JSON:API sent only with %s, even alongside a wildcard',
    (_scenario, accept) => {
      expect(acceptsJsonApi(accept)).toBe(false)
    }
  )

  test('takes the highest weight when JSON:API is listed twice', () => {
    expect(
      acceptsJsonApi('application/vnd.api+json; q=0, application/vnd.api+json')
    ).toBe(true)
  })

  test('accepts JSON:API with a lower weight alongside a wildcard', () => {
    expect(acceptsJsonApi('application/vnd.api+json; q=0.5, */*')).toBe(true)
  })

  test('does not accept a media range whose weight is not a number', () => {
    expect(acceptsJsonApi('application/vnd.api+json; q=x')).toBe(false)
  })

  test('ignores parameters after the weight, as they are not media type parameters', () => {
    expect(acceptsJsonApi('application/vnd.api+json; q=1; charset=utf-8')).toBe(
      true
    )
  })
})
