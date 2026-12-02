import { saveDataAssetAction } from '#/repositories/data-asset-actions.js'

const TODAY = new Date('2026-12-02T00:00:00.000Z')
const DATABASE = Object.freeze({ db: {}, logger: {} })
const ACTION = Object.freeze({
  id: '00000000-0000-4000-8000-0000000000f1',
  revision: 1,
  today: TODAY,
  entries: [],
  userId: '00000000-0000-4000-8000-0000000000f2',
  now: new Date('2026-12-02T09:30:00.000Z')
})

describe('#data asset actions repository', () => {
  // Every write the actions make is tested through their routes. These are
  // the guards that stop anything else being written
  test.each([
    [
      'a return to Draft, which only a material change makes',
      { publicationStateCode: 'DRAFT' }
    ],
    [
      'a state an administrator added',
      { publicationStateCode: 'UNDER_REVIEW' }
    ],
    ['no publication state', { deletionDate: TODAY }],
    [
      'a field an action never sets',
      { publicationStateCode: 'RETIRED', titleName: 'Example' }
    ],
    [
      'a date that is not a date',
      { publicationStateCode: 'RETIRED', deletionDate: '2027-03-31' }
    ]
  ])('refuses %s', async (_what, set) => {
    await expect(
      saveDataAssetAction(DATABASE, { ...ACTION, set })
    ).rejects.toThrow(
      'An action sets the publication state, and only the Acceptance or Deletion Date'
    )
  })

  test.each([
    [
      'a target that is not text',
      {
        id: ACTION.id,
        targetResourceIdentifier: 1,
        relationshipTypeCode: 'REPLACED_BY'
      }
    ],
    [
      'a type that is not text',
      {
        id: ACTION.id,
        targetResourceIdentifier: 'DA11112',
        relationshipTypeCode: {}
      }
    ]
  ])('refuses a relationship with %s', async (_what, relationship) => {
    await expect(
      saveDataAssetAction(DATABASE, {
        ...ACTION,
        set: { publicationStateCode: 'DEPRECATED' },
        relationships: [relationship]
      })
    ).rejects.toThrow("A relationship's target and type are text")
  })
})
