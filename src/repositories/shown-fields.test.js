import {
  SHOWN_SYSTEM_FIELDS,
  onlyShownFields,
  shownFieldsProjection
} from './shown-fields.js'

describe('#shown fields', () => {
  const projection = shownFieldsProjection(['name', ...SHOWN_SYSTEM_FIELDS])

  test('reads only the named fields', () => {
    expect(projection).toEqual({
      name: 1,
      systemCreatedDateTime: 1,
      systemUpdatedDateTime: 1,
      systemRevisionNumber: 1
    })
    expect(Object.isFrozen(projection)).toBe(true)
  })

  test('keeps only the shown fields and the ID, never who created or changed the record', () => {
    const savedAt = new Date('2026-12-01T10:30:00.000Z')

    expect(
      onlyShownFields(
        {
          _id: 'an ID',
          name: 'Example Record',
          internalNote: 'Never shown',
          systemCreatedDateTime: savedAt,
          systemCreatedByUserId: 'eeeeeeee-5555-4555-8555-555555555555',
          systemUpdatedDateTime: savedAt,
          systemUpdatedByUserId: 'eeeeeeee-5555-4555-8555-555555555555',
          systemRevisionNumber: 1
        },
        projection
      )
    ).toEqual({
      _id: 'an ID',
      name: 'Example Record',
      systemCreatedDateTime: savedAt,
      systemUpdatedDateTime: savedAt,
      systemRevisionNumber: 1
    })
  })
})
