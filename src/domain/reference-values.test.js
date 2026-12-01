import { isDeliveryMechanism } from './reference-values.js'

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
