import { inGroups } from '#/common/helpers/in-groups.js'

describe('#inGroups', () => {
  test('puts the items in groups of at most the size, in order', () => {
    expect(inGroups([1, 2, 3, 4, 5], 2)).toEqual([[1, 2], [3, 4], [5]])
  })

  test('gives no groups for no items', () => {
    expect(inGroups([], 2)).toEqual([])
  })
})
