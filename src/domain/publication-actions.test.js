import {
  actionHistoryEntry,
  publicationOf
} from '#/domain/publication-actions.js'

const day = (text) => new Date(`${text}T00:00:00.000Z`)
const TODAY = day('2026-12-02')
const MADE_BY = Object.freeze({
  userId: '00000000-0000-4000-8000-0000000000d1',
  roleCode: 'DATA_STEWARD'
})
const NOW = new Date('2026-12-02T09:30:00.000Z')

describe('#publication actions', () => {
  describe('publishing (S26, Q29)', () => {
    test('a first publication makes it PUBLISHED and sets the Acceptance Date to today', () => {
      expect(
        publicationOf({ publicationStateCode: 'DRAFT' }, { today: TODAY })
      ).toEqual({
        set: { publicationStateCode: 'PUBLISHED', acceptanceDate: TODAY },
        recorded: {
          attributeChanges: [
            {
              attributeName: 'publicationState',
              previousValue: 'DRAFT',
              newValue: 'PUBLISHED'
            },
            {
              attributeName: 'acceptanceDate',
              previousValue: null,
              newValue: TODAY
            }
          ],
          itemChanges: []
        }
      })
    })

    test('publishing again keeps the first Acceptance Date', () => {
      const { set, recorded } = publicationOf(
        { publicationStateCode: 'DRAFT', acceptanceDate: day('2026-02-01') },
        { today: TODAY }
      )

      expect(set).toEqual({ publicationStateCode: 'PUBLISHED' })
      expect(recorded.attributeChanges).toEqual([
        {
          attributeName: 'publicationState',
          previousValue: 'DRAFT',
          newValue: 'PUBLISHED'
        }
      ])
    })
  })

  describe('the change history entry', () => {
    test.each([
      ['publish', 'PUBLISHED'],
      ['deprecate', 'DEPRECATED'],
      ['retire', 'RETIRED']
    ])('%s makes a %s entry with who, the role and when', (action, type) => {
      const recorded = { attributeChanges: [], itemChanges: [] }

      expect(
        actionHistoryEntry(action, recorded, { madeBy: MADE_BY, now: NOW })
      ).toEqual({
        changeTypeCode: type,
        madeByRoleCode: 'DATA_STEWARD',
        attributeChanges: [],
        itemChanges: [],
        systemCreatedDateTime: NOW,
        systemCreatedByUserId: MADE_BY.userId
      })
    })
  })
})
