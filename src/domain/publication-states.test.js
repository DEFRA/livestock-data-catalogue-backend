import {
  isAllowedStateChange,
  isFirstPublication,
  mayRecordDeletionDate,
  publicationActions,
  stateAfter,
  stateChangeRefusal
} from '#/domain/publication-states.js'

const { publish, deprecate, retire } = publicationActions

describe('#publication states (S11)', () => {
  describe('the allowed state changes', () => {
    test.each([
      [publish, 'DRAFT', 'PUBLISHED'],
      [deprecate, 'PUBLISHED', 'DEPRECATED'],
      [retire, 'DRAFT', 'RETIRED'],
      [retire, 'PUBLISHED', 'RETIRED'],
      [retire, 'DEPRECATED', 'RETIRED']
    ])('%s takes a data asset from %s to %s', (action, from, to) => {
      expect(isAllowedStateChange(action, from)).toBe(true)
      expect(stateChangeRefusal(action, from)).toBeNull()
      expect(stateAfter(action)).toBe(to)
    })

    test('a draft that was never published can be retired, with no checks (Q22)', () => {
      expect(isAllowedStateChange(retire, 'DRAFT')).toBe(true)
    })
  })

  describe('the refused state changes (409 INVALID_STATE_CHANGE)', () => {
    test.each([
      [publish, 'PUBLISHED', 'Only a draft can be published'],
      [
        publish,
        'DEPRECATED',
        'A deprecated or retired data asset cannot be published again'
      ],
      [
        publish,
        'RETIRED',
        'A deprecated or retired data asset cannot be published again'
      ],
      [deprecate, 'DRAFT', 'Only a published data asset can be deprecated'],
      [
        deprecate,
        'DEPRECATED',
        'Only a published data asset can be deprecated'
      ],
      [deprecate, 'RETIRED', 'Only a published data asset can be deprecated'],
      [retire, 'RETIRED', 'A retired data asset cannot be retired again']
    ])('%s refuses a data asset in %s: "%s"', (action, from, refusal) => {
      expect(isAllowedStateChange(action, from)).toBe(false)
      expect(stateChangeRefusal(action, from)).toBe(refusal)
    })

    test.each([publish, deprecate, retire])(
      '%s has no behaviour for a state an administrator added (BQ12)',
      (action) => {
        expect(isAllowedStateChange(action, 'UNDER_REVIEW')).toBe(false)
        expect(stateChangeRefusal(action, 'UNDER_REVIEW')).toEqual(
          expect.any(String)
        )
      }
    )

    test('an action that does not exist is a coding mistake', () => {
      expect(() => isAllowedStateChange('approve', 'DRAFT')).toThrow(
        "approve isn't a publication action"
      )
    })
  })

  describe('the Acceptance Date (S26, Q29)', () => {
    test('a data asset with no Acceptance Date has never been published', () => {
      expect(isFirstPublication({ publicationStateCode: 'DRAFT' })).toBe(true)
    })

    test('a draft with an Acceptance Date was published before, so publishing again keeps it', () => {
      expect(
        isFirstPublication({
          publicationStateCode: 'DRAFT',
          acceptanceDate: new Date('2026-02-01T00:00:00.000Z')
        })
      ).toBe(false)
    })
  })

  describe('the Deletion Date (S06)', () => {
    test.each([
      ['PUBLISHED', true],
      ['DEPRECATED', true],
      ['DRAFT', false],
      ['RETIRED', false]
    ])('retiring a %s data asset may record it: %s', (state, allowed) => {
      expect(mayRecordDeletionDate(state)).toBe(allowed)
    })
  })
})
