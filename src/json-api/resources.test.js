import { shownAttributes, systemMeta } from './resources.js'

describe('#shownAttributes', () => {
  test('gives only the named attributes the record has', () => {
    expect(
      shownAttributes(
        {
          name: 'Example Record',
          description: undefined,
          internalNote: 'Never shown'
        },
        ['name', 'description']
      )
    ).toEqual({ name: 'Example Record' })
  })
})

describe('#systemMeta', () => {
  test('gives when the record was created and changed, as ISO 8601 text, and its revision, never who changed it', () => {
    expect(
      systemMeta({
        systemCreatedDateTime: new Date('2026-12-01T10:30:00.000Z'),
        systemCreatedByUserId: 'eeeeeeee-5555-4555-8555-555555555555',
        systemUpdatedDateTime: new Date('2026-12-02T11:00:00.000Z'),
        systemUpdatedByUserId: 'eeeeeeee-5555-4555-8555-555555555555',
        systemRevisionNumber: 2
      })
    ).toEqual({
      systemCreatedDateTime: '2026-12-01T10:30:00.000Z',
      systemUpdatedDateTime: '2026-12-02T11:00:00.000Z',
      systemRevisionNumber: 2
    })
  })
})
