import {
  dataAssetDetailsOf,
  idOrThrow
} from '#/database/changes/starting-data-asset-details.js'
import { idFromText, newId } from '#/repositories/ids.js'

const ORGANISATION_ID = newId().toHexString()
const GROUP_ID = newId().toHexString()
const SERVICE_ID = newId().toHexString()
const INFORMATION_ID = newId().toHexString()
const KEYWORD_ID = newId().toHexString()

// Made-up starting data asset, in the shape of the real one
const spec = Object.freeze({
  domainCode: 'ANIMAL',
  deliveryGroupName: 'Example Group',
  informationAssetName: 'Example Information Asset',
  validFromDate: '2026-12-11',
  custodians: [
    { organisationName: 'Example Body', effectiveFromDate: '2026-12-12' }
  ],
  keywordNames: ['Example Keyword'],
  distributions: [
    {
      name: 'Example API',
      distributionTypeCode: 'API',
      dataServiceName: 'Example Service'
    }
  ]
})

function links(informationAssetId = INFORMATION_ID) {
  return {
    organisationIds: new Map([['Example Body', ORGANISATION_ID]]),
    deliveryGroupIds: new Map([['Example Group', GROUP_ID]]),
    dataServiceIds: new Map([['Example Service', SERVICE_ID]]),
    informationAssetIds: new Map([
      ['Example Information Asset', informationAssetId]
    ]),
    keywordIds: new Map([['Example Keyword', KEYWORD_ID]])
  }
}

describe('#the starting data asset’s details', () => {
  test('are in stored form: BSON IDs, business dates, and each custodian and distribution with its own _id', () => {
    const details = dataAssetDetailsOf(spec, links())

    expect(details).toEqual({
      domainCode: 'ANIMAL',
      deliveryGroupId: idFromText(GROUP_ID),
      informationAssetId: idFromText(INFORMATION_ID),
      validFromDate: new Date('2026-12-11T00:00:00.000Z'),
      custodians: [
        {
          _id: expect.anything(),
          organisationId: idFromText(ORGANISATION_ID),
          effectiveFromDate: new Date('2026-12-12T00:00:00.000Z')
        }
      ],
      keywordIds: [idFromText(KEYWORD_ID)],
      distributions: [
        {
          _id: expect.anything(),
          name: 'Example API',
          distributionTypeCode: 'API',
          dataServiceId: idFromText(SERVICE_ID)
        }
      ]
    })
  })

  test('have no information asset link when the change found one it must not link to', () => {
    const details = dataAssetDetailsOf(spec, links(null))

    expect(details).not.toHaveProperty('informationAssetId')
    expect(details.custodians).toHaveLength(1)
    expect(details.validFromDate).toEqual(new Date('2026-12-11T00:00:00.000Z'))
  })

  test('fail with a clear error for a name that is not there, and for a date that is not real', () => {
    expect(() => idOrThrow(new Map(), 'Example', 'organisation')).toThrow(
      'A starting record links to a missing organisation: Example'
    )
    expect(() =>
      dataAssetDetailsOf({ ...spec, validFromDate: '2026-02-30' }, links())
    ).toThrow(TypeError)
  })
})
