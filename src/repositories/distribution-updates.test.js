import { Long, UUID } from 'mongodb'

import {
  newDistributionId,
  toStoredDistribution
} from '#/repositories/distribution-updates.js'

const ID = '00000000-0000-4000-8000-000000000601'
const DATA_SERVICE_ID = '00000000-0000-4000-8000-000000000501'

describe('#distribution updates repository', () => {
  test('stores a distribution’s ID and data service as BSON UUIDs, and the rest as it is', () => {
    expect(
      toStoredDistribution({
        id: ID,
        name: 'Example API',
        licenceCode: 'OGL',
        accessReference: 'https://api.example.gov.uk/movements',
        dataServiceId: DATA_SERVICE_ID,
        byteSizeQuantity: 1024
      })
    ).toEqual({
      _id: new UUID(ID),
      name: 'Example API',
      licenceCode: 'OGL',
      accessReference: 'https://api.example.gov.uk/movements',
      dataServiceId: new UUID(DATA_SERVICE_ID),
      byteSizeQuantity: 1024
    })
  })

  test.each([
    ['2 GB less a byte, which an int holds', 2_147_483_647, 2_147_483_647],
    [
      'a file over 2 GB, as a long (data model, section 3.1.1)',
      2_147_483_648,
      Long.fromNumber(2_147_483_648)
    ],
    [
      'the largest whole number held exactly',
      Number.MAX_SAFE_INTEGER,
      Long.fromNumber(Number.MAX_SAFE_INTEGER)
    ]
  ])('stores %s', (_scenario, size, storedSize) => {
    expect(
      toStoredDistribution({ id: ID, name: 'Example', byteSizeQuantity: size })
        .byteSizeQuantity
    ).toEqual(storedSize)
  })

  test.each([
    ['no name', { id: ID }],
    ['a name that isn’t text', { id: ID, name: 7 }],
    ['a field a distribution doesn’t have', { id: ID, name: 'A', $where: 'x' }],
    ['a code that isn’t text', { id: ID, name: 'A', licenceCode: ['OGL'] }],
    ['a negative size', { id: ID, name: 'A', byteSizeQuantity: -1 }],
    ['a fractional size', { id: ID, name: 'A', byteSizeQuantity: 1.5 }],
    ['a size given as text', { id: ID, name: 'A', byteSizeQuantity: '1' }],
    ['an ID that isn’t one', { id: 'not-an-id', name: 'A' }],
    [
      'a data service ID that isn’t one',
      { id: ID, name: 'A', dataServiceId: { $ne: null } }
    ]
  ])('refuses %s, which the route never sends', (_scenario, distribution) => {
    expect(() => toStoredDistribution(distribution)).toThrow(TypeError)
  })

  test('makes a new internal ID, as lower-case UUID text', () => {
    expect(newDistributionId()).toMatch(
      /^[\da-f]{8}-[\da-f]{4}-4[\da-f]{3}-[89ab][\da-f]{3}-[\da-f]{12}$/
    )
  })
})
