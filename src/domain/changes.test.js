import { changesAnything, changesToRecord } from './changes.js'

const REMOVABLE = new Set(['description'])
const STORED = Object.freeze({
  name: 'Example Record',
  description: 'A made-up record'
})

describe('#what a change does to a record', () => {
  test('sets each member sent with a new value, even when only the case changes', () => {
    expect(
      changesToRecord(
        STORED,
        { name: 'Example record', description: 'Another made-up record' },
        REMOVABLE
      )
    ).toEqual({
      set: { name: 'Example record', description: 'Another made-up record' },
      unset: []
    })
  })

  test('removes a removable member sent as null', () => {
    expect(changesToRecord(STORED, { description: null }, REMOVABLE)).toEqual({
      set: {},
      unset: ['description']
    })
  })

  test('changes nothing for members sent with the values they have, or removed when they have none', () => {
    const changes = changesToRecord(
      { name: 'Example Record' },
      { name: 'Example Record', description: null },
      REMOVABLE
    )

    expect(changes).toEqual({ set: {}, unset: [] })
    expect(changesAnything(changes)).toBe(false)
  })

  test('never removes a member that is not removable, which is needed to save', () => {
    expect(() => changesToRecord(STORED, { name: null }, REMOVABLE)).toThrow(
      new TypeError("name is needed to save, so can't be removed")
    )
  })

  test('says a change that sets or removes a member changes something', () => {
    expect(changesAnything({ set: { name: 'x' }, unset: [] })).toBe(true)
    expect(changesAnything({ set: {}, unset: ['description'] })).toBe(true)
  })
})
