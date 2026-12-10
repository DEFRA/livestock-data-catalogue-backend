import { newDataAsset } from '#/domain/data-asset-creation.js'

const TODAY = new Date('2026-11-25T00:00:00.000Z')

describe('#a new data asset', () => {
  test('S05 and S11: starts as a draft, reviewed every 12 months, with today’s Metadata Date and its creator as its Data Steward from today', () => {
    expect(
      newDataAsset({
        titleName: 'Example Animal Movements',
        description: 'Example movements between holdings',
        organisationId: '00000000-0000-4000-8000-000000000101',
        stewardPersonId: '00000000-0000-4000-8000-000000000201',
        today: TODAY
      })
    ).toEqual({
      titleName: 'Example Animal Movements',
      description: 'Example movements between holdings',
      organisationId: '00000000-0000-4000-8000-000000000101',
      publicationStateCode: 'DRAFT',
      metadataDate: TODAY,
      reviewFrequencyMonthQuantity: 12,
      governanceAssignments: [
        {
          personId: '00000000-0000-4000-8000-000000000201',
          governanceRoleCode: 'DATA_STEWARD',
          effectiveFromDate: TODAY
        }
      ]
    })
  })

  test('LDATSPR-68: with no steward, as for a starting record the service adds itself, it has no governance assignments and everything else is the same', () => {
    expect(
      newDataAsset({
        titleName: 'Example Animal Movements',
        description: 'Example movements between holdings',
        organisationId: '00000000-0000-4000-8000-000000000101',
        today: TODAY
      })
    ).toEqual({
      titleName: 'Example Animal Movements',
      description: 'Example movements between holdings',
      organisationId: '00000000-0000-4000-8000-000000000101',
      publicationStateCode: 'DRAFT',
      metadataDate: TODAY,
      reviewFrequencyMonthQuantity: 12,
      governanceAssignments: []
    })
  })
})
