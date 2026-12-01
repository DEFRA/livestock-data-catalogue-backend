import { changesToDeliveryGroup, isRemovableMember } from './delivery-groups.js'

const STORED = Object.freeze({
  name: 'Example Delivery Group',
  description: 'A made-up delivery group',
  organisationId: '00000000-0000-4000-8000-000000000002'
})

describe('#what a change does to a delivery group (S04)', () => {
  test('Rename a Delivery Group, even when only the case changes', () => {
    expect(
      changesToDeliveryGroup(STORED, { name: 'Example delivery group' })
    ).toEqual({ set: { name: 'Example delivery group' }, unset: [] })
  })

  test('changes its description, and removes it when sent as null', () => {
    expect(
      changesToDeliveryGroup(STORED, { description: 'Another description' })
    ).toEqual({ set: { description: 'Another description' }, unset: [] })
    expect(changesToDeliveryGroup(STORED, { description: null })).toEqual({
      set: {},
      unset: ['description']
    })
  })

  test('changes nothing when sent the values it already has (D40)', () => {
    expect(
      changesToDeliveryGroup(STORED, {
        name: 'Example Delivery Group',
        description: 'A made-up delivery group'
      })
    ).toEqual({ set: {}, unset: [] })
  })

  test.each(['name', 'organisationId'])(
    'never removes %s, which is needed to save',
    (member) => {
      expect(() => changesToDeliveryGroup(STORED, { [member]: null })).toThrow(
        TypeError
      )
    }
  )
})

describe('#the members a change to a delivery group can remove', () => {
  test('can remove its description', () => {
    expect(isRemovableMember('description')).toBe(true)
  })

  test.each(['name', 'organisationId', 'systemRevisionNumber'])(
    'can never remove %s',
    (member) => {
      expect(isRemovableMember(member)).toBe(false)
    }
  )
})
