import { unknownCodeDetail, isDeliveryMechanism } from './reference-values.js'

describe('#delivery mechanisms are not data asset types (S08)', () => {
  test.each(['API', 'EVENT_STREAM', 'FILE', 'DATABASE_VIEW'])(
    'says %s is a delivery mechanism, which belongs to Distribution Type',
    (code) => {
      expect(isDeliveryMechanism(code)).toBe(true)
    }
  )

  test.each(['GEOSPATIAL_DATA', 'MASTER_DATA', 'APIS', 'DOWNLOAD'])(
    'says %s is not a delivery mechanism',
    (code) => {
      expect(isDeliveryMechanism(code)).toBe(false)
    }
  )
})

describe('#unknownCodeDetail', () => {
  test('repeats a well-formed code in the story’s words (S25)', () => {
    expect(unknownCodeDetail('SECRETIVE', 'Security Classification')).toBe(
      '"SECRETIVE" is not a recognised Security Classification'
    )
  })

  test('never repeats text that isn’t a code', () => {
    expect(unknownCodeDetail('"><b>', 'Category')).toBe(
      'The Category is not recognised'
    )
  })
})
