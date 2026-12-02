import {
  actionHistoryEntry,
  deprecationOf,
  publicationOf,
  retirementOf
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

  describe('deprecating (S11, S16)', () => {
    const EARLIER = Object.freeze({
      id: 'earlier',
      targetResourceIdentifier: 'DA11113',
      relationshipTypeCode: 'REPLACED_BY'
    })
    const RELATED = Object.freeze({
      id: 'related',
      targetResourceIdentifier: 'https://example.org/report',
      relationshipTypeCode: 'RELATED_TO'
    })
    const published = {
      publicationStateCode: 'PUBLISHED',
      relationships: [EARLIER, RELATED]
    }

    test('a replacement replaces the earlier one, and both are recorded', () => {
      const effect = deprecationOf(published, {
        replacement: { id: 'new', targetResourceIdentifier: 'DA11112' }
      })
      const added = {
        id: 'new',
        targetResourceIdentifier: 'DA11112',
        relationshipTypeCode: 'REPLACED_BY'
      }

      expect(effect).toEqual({
        set: { publicationStateCode: 'DEPRECATED' },
        relationships: [RELATED, added],
        recorded: {
          attributeChanges: [
            {
              attributeName: 'publicationState',
              previousValue: 'PUBLISHED',
              newValue: 'DEPRECATED'
            }
          ],
          itemChanges: [
            {
              memberName: 'dataAssetRelationships',
              changeKindCode: 'REMOVED',
              itemId: 'earlier',
              targetResourceIdentifier: 'DA11113',
              relationshipTypeCode: 'REPLACED_BY'
            },
            {
              memberName: 'dataAssetRelationships',
              changeKindCode: 'ADDED',
              itemId: 'new',
              targetResourceIdentifier: 'DA11112',
              relationshipTypeCode: 'REPLACED_BY'
            }
          ]
        },
        listFull: false
      })
    })

    test('the replacement it already records is kept, so its relationships do not change', () => {
      const effect = deprecationOf(published, {
        replacement: { id: 'new', targetResourceIdentifier: 'DA11113' }
      })

      expect(effect.relationships).toBeUndefined()
      expect(effect.recorded.itemChanges).toEqual([])
    })

    test('no replacement leaves its relationships as they are', () => {
      const effect = deprecationOf(
        { publicationStateCode: 'PUBLISHED' },
        { replacement: null }
      )

      expect(effect.relationships).toBeUndefined()
      expect(effect.recorded.itemChanges).toEqual([])
      expect(effect.listFull).toBe(false)
    })

    test('a replacement that would be the 101st relationship makes the list full (A8)', () => {
      const relationships = Array.from({ length: 100 }, (_, position) => ({
        ...RELATED,
        id: `related-${position}`
      }))

      expect(
        deprecationOf(
          { publicationStateCode: 'PUBLISHED', relationships },
          { replacement: { id: 'new', targetResourceIdentifier: 'DA11112' } }
        ).listFull
      ).toBe(true)
    })
  })

  describe('retiring (S06, S11, Q22)', () => {
    test('a published data asset is retired with its Deletion Date', () => {
      expect(
        retirementOf(
          { publicationStateCode: 'PUBLISHED' },
          { deletionDate: day('2027-03-31') }
        )
      ).toEqual({
        set: {
          publicationStateCode: 'RETIRED',
          deletionDate: day('2027-03-31')
        },
        recorded: {
          attributeChanges: [
            {
              attributeName: 'publicationState',
              previousValue: 'PUBLISHED',
              newValue: 'RETIRED'
            },
            {
              attributeName: 'deletionDate',
              previousValue: null,
              newValue: day('2027-03-31')
            }
          ],
          itemChanges: []
        }
      })
    })

    test('a draft is retired with no Deletion Date', () => {
      expect(retirementOf({ publicationStateCode: 'DRAFT' }, {}).set).toEqual({
        publicationStateCode: 'RETIRED'
      })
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
